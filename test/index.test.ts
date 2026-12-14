import { createTestApp, type TestApp } from '@luckylillia-dev/plugin-sdk/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as plugin from '../src/index.js'
import { matchBanWord } from '../src/filter.js'

let app: TestApp

beforeEach(async () => {
  app = await createTestApp()
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await app.dispose()
})

interface MockNTQQOptions {
  selfId?: string
  selfUid?: string
  ownerUid?: string
  memberRole?: number
  errorCode?: number
  errorMsg?: string
}

function createNativeNTQQBot(options: MockNTQQOptions = {}) {
  const selfId = options.selfId ?? '100001'
  const selfUid = options.selfUid ?? 'u_bot'
  const ownerUid = options.ownerUid ?? selfUid
  const memberRole = options.memberRole ?? (ownerUid === selfUid ? 4 : 3)

  const getGroup = vi.fn(async (_groupCode: number, _forceUpdate: boolean) => ({
    groupCode: _groupCode,
    ownerUid,
    memberRole,
  }))
  const setGroupMemberSpecialTitle = vi.fn(async (_groupCode: number, _uid: string, _title: string) => ({
    errorCode: options.errorCode ?? 0,
    errorMsg: options.errorMsg ?? '',
  }))
  const getUidByUin = vi.fn(async (uin: number, _groupCode?: number) => {
    if (String(uin) === selfId) return selfUid
    return `u_${uin}`
  })

  const bot = app.bot({
    platform: 'ntqq',
    selfId,
    internal: {
      groups: { getGroup, setGroupMemberSpecialTitle },
      users: { getUidByUin },
    },
  })

  return Object.assign(bot, { getGroup, setGroupMemberSpecialTitle, getUidByUin })
}

describe('special-title plugin', () => {
  it('sets a special title on NTQQ when the bot is group owner', async () => {
    await app.ctx.plugin(plugin, {})
    const bot = createNativeNTQQBot()

    expect(await bot.receive('头衔 摸鱼王', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(bot.getGroup).toHaveBeenCalledWith(518662028, true)
    expect(bot.getUidByUin).toHaveBeenCalledWith(200002, 518662028)
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledWith(518662028, 'u_200002', '摸鱼王')

    expect(await bot.receive('/头衔 吉祥物', { guildId: '518662028', userId: '200003' })).toEqual([])
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledWith(518662028, 'u_200003', '吉祥物')
    // Second call within TTL hits owner cache
    expect(bot.getGroup).toHaveBeenCalledTimes(1)

    expect(await bot.receive('<at id="100001"/> 头衔 熬夜冠军', { guildId: '518662028', userId: '200004' })).toEqual([])
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledWith(518662028, 'u_200004', '熬夜冠军')
  })

  it('ignores non-NTQQ platforms completely and forwards to downstream middleware', async () => {
    await app.ctx.plugin(plugin, {})
    const downstream = vi.fn(async (_session, next) => next())
    app.ctx.on('bot/message', downstream)

    const qqBot = app.bot({ platform: 'qq', selfId: 'appid-1' })
    const tgBot = app.bot({ platform: 'telegram', selfId: 'tg-1' })

    expect(await qqBot.receive('头衔 摸鱼王', { guildId: 'group-openid', userId: 'user-openid' })).toEqual([])
    expect(await qqBot.receive('头衔', { guildId: 'group-openid', userId: 'user-openid' })).toEqual([])
    expect(await tgBot.receive('/头衔 摸鱼王', { guildId: '-1001234', userId: '42' })).toEqual([])
    expect(downstream).toHaveBeenCalledTimes(3)
  })

  it('handles NTQQ private chats safely', async () => {
    await app.ctx.plugin(plugin, {})
    const downstream = vi.fn(async (_session, next) => next())
    app.ctx.on('bot/message', downstream)
    const bot = createNativeNTQQBot()

    // Bare "头衔" in DM passes through silently
    expect(await bot.receive('头衔', { userId: '200002' })).toEqual([])
    expect(downstream).toHaveBeenCalledTimes(1)

    // Explicit argument in DM explains it is group-only
    expect(await bot.receive('头衔 摸鱼王', { userId: '200002' })).toEqual(['头衔设置仅支持在 QQ 群内使用。'])
    expect(bot.setGroupMemberSpecialTitle).not.toHaveBeenCalled()
  })

  it('refuses to set special title when bot is admin or normal member instead of group owner', async () => {
    await app.ctx.plugin(plugin, {})
    const downstream = vi.fn(async (_session, next) => next())
    app.ctx.on('bot/message', downstream)

    const adminBot = createNativeNTQQBot({ selfId: '100001', selfUid: 'u_bot', ownerUid: 'u_real_owner', memberRole: 3 })
    expect(await adminBot.receive('头衔 摸鱼王', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(adminBot.setGroupMemberSpecialTitle).not.toHaveBeenCalled()
    expect(downstream).toHaveBeenCalledTimes(1)

    // Configured notOwner reply sends feedback instead of staying silent
    await app.ctx.registry.delete(plugin)
    await app.ctx.plugin(plugin, { replies: { notOwner: '我不是群主，没法发头衔。' } })
    const normalBot = createNativeNTQQBot({ selfId: '100002', selfUid: 'u_bot2', ownerUid: 'u_real_owner', memberRole: 2 })
    expect(await normalBot.receive('头衔 摸鱼王', { guildId: '518662028', userId: '200002' })).toEqual(['我不是群主，没法发头衔。'])
    expect(normalBot.setGroupMemberSpecialTitle).not.toHaveBeenCalled()
  })

  it('recognizes owner via ownerUid even when getGroup fallback reports memberRole Normal', async () => {
    await app.ctx.plugin(plugin, {})
    const bot = createNativeNTQQBot({ selfUid: 'u_bot', ownerUid: 'u_bot', memberRole: 2 })

    expect(await bot.receive('头衔 摸鱼王', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledWith(518662028, 'u_200002', '摸鱼王')
  })

  it('falls back to getGuildMember and legacy OneBot internal methods on older NTQQ builds', async () => {
    await app.ctx.plugin(plugin, {})
    const setGroupSpecialTitle = vi.fn(async () => null)
    const getGuildMember = vi.fn(async (_guildId: string, _userId: string) => ({
      user: { id: '100001' },
      roles: [{ id: '4', name: 'owner' }],
    }))
    const bot = Object.assign(
      app.bot({ platform: 'ntqq', selfId: '100001', internal: { setGroupSpecialTitle } }),
      { getGuildMember },
    )

    expect(await bot.receive('头衔 老版本', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(getGuildMember).toHaveBeenCalledWith('518662028', '100001')
    expect(setGroupSpecialTitle).toHaveBeenCalledWith({
      group_id: '518662028',
      user_id: '200002',
      special_title: '老版本',
      duration: -1,
    })
  })

  it('blocks ban words using SpecialTitleBot character-set matching by default', async () => {
    await app.ctx.plugin(plugin, {
      banWords: ['群主', '林雨辰', 'lyc', '猫猫校长', '思', '   ', ''],
      matchMode: 'chars',
    })
    const bot = createNativeNTQQBot()

    for (const blocked of ['群主', '群·主', '主群', '大群里的主人', 'LYC', 'ＬｙＣ', 'l_y_c', '猫校长', '相思', '群\u200b主']) {
      expect(await bot.receive(`头衔 ${blocked}`, { guildId: '518662028', userId: '200002' }))
        .toEqual(['头衔包含屏蔽词，无法设置。'])
    }
    expect(bot.setGroupMemberSpecialTitle).not.toHaveBeenCalled()

    // Partial overlap or unrelated titles pass
    expect(await bot.receive('头衔 群友', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(await bot.receive('头衔 摸鱼王', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledTimes(2)
  })

  it('supports substring ban-word mode and silent blocked replies', async () => {
    await app.ctx.plugin(plugin, {
      banWords: ['群主', 'lyc'],
      matchMode: 'substring',
      replies: { blocked: '' },
    })
    const bot = createNativeNTQQBot()

    // Contiguous matches (including case/full-width/zero-width normalization) are blocked silently
    expect(await bot.receive('头衔 假群主', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(await bot.receive('头衔 群\u200b主', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(await bot.receive('头衔 ＬＹＣ', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(bot.setGroupMemberSpecialTitle).not.toHaveBeenCalled()

    // Non-contiguous characters are allowed in substring mode
    expect(await bot.receive('头衔 群里之主', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledWith(518662028, 'u_200002', '群里之主')
  })

  it('enforces UTF-8 byte length limit and supports disabling it', async () => {
    await app.ctx.plugin(plugin, { maxBytes: 18 })
    const bot = createNativeNTQQBot()

    // 6 Chinese chars = 18 UTF-8 bytes -> allowed
    expect(await bot.receive('头衔 一二三四五六', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledWith(518662028, 'u_200002', '一二三四五六')

    // 7 Chinese chars = 21 UTF-8 bytes -> rejected
    expect(await bot.receive('头衔 一二三四五六七', { guildId: '518662028', userId: '200002' }))
      .toEqual(['头衔过长，最多 18 字节（约 6 个汉字）。'])
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledTimes(1)

    // 18 ASCII chars -> allowed, 19 -> rejected
    expect(await bot.receive('头衔 123456789012345678', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(await bot.receive('头衔 1234567890123456789', { guildId: '518662028', userId: '200002' }))
      .toEqual(['头衔过长，最多 18 字节（约 6 个汉字）。'])
  })

  it('extracts plain text cleanly and handles empty or non-text inputs', async () => {
    await app.ctx.plugin(plugin, { allowClear: false })
    const bot = createNativeNTQQBot()

    expect(await bot.receive('头衔', { guildId: '518662028', userId: '200002' }))
      .toEqual(['请在指令后输入要设置的头衔，用法：头衔 &lt;具体头衔&gt;'])
    expect(await bot.receive('头衔 <img src="https://example.com/a.png"/>', { guildId: '518662028', userId: '200002' }))
      .toEqual(['头衔仅支持纯文本内容，用法：头衔 &lt;具体头衔&gt;'])

    // Unescapes HTML entities and strips inline elements
    expect(await bot.receive('头衔 A&amp;B<face id="13"/>', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledWith(518662028, 'u_200002', 'A&B')
  })

  it('clears special title when allowClear is enabled and rejects non-text clearing', async () => {
    await app.ctx.plugin(plugin, { allowClear: true })
    const bot = createNativeNTQQBot()

    expect(await bot.receive('头衔 <img src="https://example.com/a.png"/>', { guildId: '518662028', userId: '200002' }))
      .toEqual(['头衔仅支持纯文本内容，用法：头衔 &lt;具体头衔&gt;'])
    expect(bot.setGroupMemberSpecialTitle).not.toHaveBeenCalled()

    expect(await bot.receive('头衔', { guildId: '518662028', userId: '200002' })).toEqual(['已清除你的群头衔。'])
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledWith(518662028, 'u_200002', '')
  })

  it('renders custom templates safely without allowing markup or {at} injection from user titles', async () => {
    await app.ctx.plugin(plugin, {
      replies: {
        success: '{at} 头衔已设为「{title}」',
      },
    })
    const bot = createNativeNTQQBot()

    expect(await bot.receive('头衔 &lt;at/&gt;{at}', { guildId: '518662028', userId: '200002' }))
      .toEqual(['<at id="200002"/> 头衔已设为「&lt;at/&gt;{at}」'])
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledWith(518662028, 'u_200002', '<at/>{at}')
  })

  it('enforces per-user cooldown only after successful updates', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'))
    await app.ctx.plugin(plugin, { cooldown: 10 })
    const bot = createNativeNTQQBot()

    // Rejected by ban word should not trigger cooldown
    expect(await bot.receive('头衔 群主', { guildId: '518662028', userId: '200002' }))
      .toEqual(['头衔包含屏蔽词，无法设置。'])

    expect(await bot.receive('头衔 摸鱼王', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(await bot.receive('头衔 新头衔', { guildId: '518662028', userId: '200002' }))
      .toEqual(['头衔设置过于频繁，请在 10 秒后再试。'])
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(10_000)
    expect(await bot.receive('头衔 新头衔', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledTimes(2)
  })

  it('supports custom and silent cooldown replies', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'))
    await app.ctx.plugin(plugin, {
      cooldown: 10,
      replies: { cooldown: '{at} 歇一歇，等 {remain} 秒再改「{title}」' },
    })
    const bot = createNativeNTQQBot()

    expect(await bot.receive('头衔 摸鱼王', { guildId: '518662028', userId: '200002' })).toEqual([])
    vi.advanceTimersByTime(3_000)
    expect(await bot.receive('头衔 新头衔', { guildId: '518662028', userId: '200002' }))
      .toEqual(['<at id="200002"/> 歇一歇，等 7 秒再改「新头衔」'])
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledTimes(1)

    await app.ctx.registry.delete(plugin)
    await app.ctx.plugin(plugin, { cooldown: 10, replies: { cooldown: '' } })
    expect(await bot.receive('头衔 摸鱼王', { guildId: '518662028', userId: '200003' })).toEqual([])
    expect(await bot.receive('头衔 再改一次', { guildId: '518662028', userId: '200003' })).toEqual([])
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledTimes(2)
  })

  it('reports NTQQ API errors and invalidates cached owner role on failure', async () => {
    await app.ctx.plugin(plugin, {})
    const bot = createNativeNTQQBot({ errorCode: 1007, errorMsg: 'no permission' })

    expect(await bot.receive('头衔 摸鱼王', { guildId: '518662028', userId: '200002' }))
      .toEqual(['设置头衔失败：no permission'])
    expect(bot.getGroup).toHaveBeenCalledTimes(1)

    // Next attempt re-checks group ownership because the failure invalidated the cache
    bot.getGroup.mockResolvedValueOnce({ groupCode: 518662028, ownerUid: 'u_someone_else', memberRole: 2 })
    expect(await bot.receive('头衔 摸鱼王', { guildId: '518662028', userId: '200002' })).toEqual([])
    expect(bot.getGroup).toHaveBeenCalledTimes(2)
    expect(bot.setGroupMemberSpecialTitle).toHaveBeenCalledTimes(1)
  })

  it('validates config schema defaults', () => {
    expect(plugin.Config({})).toEqual({
      banWords: ['群主', '管理员'],
      matchMode: 'chars',
      maxBytes: 18,
      allowClear: false,
      cooldown: 0,
      replies: {
        success: '',
        clear: '已清除你的群头衔。',
        blocked: '头衔包含屏蔽词，无法设置。',
        tooLong: '头衔过长，最多 {maxBytes} 字节（约 6 个汉字）。',
        cooldown: '头衔设置过于频繁，请在 {remain} 秒后再试。',
        notOwner: '',
        fail: '设置头衔失败：{error}',
      },
    })
  })

  it('handles whitespace inside ban words in chars mode', () => {
    expect(matchBanWord('groupowner', ['group owner'], 'chars')).toBe('group owner')
    expect(matchBanWord('hello', ['group owner'], 'chars')).toBeUndefined()
  })
})
