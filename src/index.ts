import { h, type Context } from '@luckylillia-dev/plugin-sdk'
import { Config } from './config.js'
import { extractPlainText, matchBanWord, renderReply, utf8ByteLength } from './filter.js'
import { describeError, NTQQ_PLATFORM, ntqqGroupId, OwnerRoleCache, setGroupSpecialTitle } from './ntqq.js'

export { Config }
export const name = 'special-title'
export const inject = ['bots', 'commands']

const MAX_COOLDOWN_ENTRIES = 4096

export function apply(ctx: Context, config: Config): void {
  const logger = ctx.logger(name)
  const ownerCache = new OwnerRoleCache()
  const cooldowns = new Map<string, number>()
  const controller = new AbortController()
  ctx.effect(() => () => controller.abort())

  function recordCooldown(key: string, at: number, cooldownMs: number): void {
    cooldowns.delete(key)
    cooldowns.set(key, at)
    if (cooldowns.size <= MAX_COOLDOWN_ENTRIES) return
    for (const [entryKey, timestamp] of cooldowns) {
      if (at - timestamp >= cooldownMs || cooldowns.size > MAX_COOLDOWN_ENTRIES) {
        cooldowns.delete(entryKey)
      }
      if (cooldowns.size <= MAX_COOLDOWN_ENTRIES) break
    }
  }

  ctx.command('头衔 [头衔:text]', '申请或设置专属群头衔（仅限 NTQQ 且机器人须为群主）', { hidden: true })
    .action(async (argv, rawTitle?: string) => {
      const { session } = argv
      if (session.bot.platform !== NTQQ_PLATFORM) {
        return argv.next()
      }

      const groupId = ntqqGroupId(session)
      if (!groupId) {
        if (rawTitle === undefined) return argv.next()
        return h.text('头衔设置仅支持在 QQ 群内使用。')
      }

      const userId = session.userId
      if (!userId) return

      let isOwner: boolean
      try {
        isOwner = await ownerCache.check(session.bot, groupId)
      } catch (error) {
        logger.warn('群 %s：检查机器人(%s) 群主身份失败：%s', groupId, session.bot.selfId, describeError(error))
        return
      }
      if (controller.signal.aborted) return

      if (!isOwner) {
        logger.debug('群 %s：机器人(%s) 不是群主，跳过头衔设置', groupId, session.bot.selfId)
        const reply = renderReply(config.replies.notOwner, userId, { groupId })
        if (reply.length) return reply
        return argv.next()
      }

      let title: string
      if (rawTitle === undefined) {
        if (!config.allowClear) {
          return h.text('请在指令后输入要设置的头衔，用法：头衔 <具体头衔>')
        }
        title = ''
      } else {
        title = extractPlainText(rawTitle)
        if (!title) {
          return h.text('头衔仅支持纯文本内容，用法：头衔 <具体头衔>')
        }
      }

      if (title) {
        const hit = matchBanWord(title, config.banWords, config.matchMode)
        if (hit !== undefined) {
          logger.info('群 %s：成员 %s 申请头衔「%s」命中屏蔽词「%s」，已拒绝', groupId, userId, title, hit)
          const reply = renderReply(config.replies.blocked, userId, { title, word: hit })
          if (reply.length) return reply
          return
        }

        if (config.maxBytes > 0 && utf8ByteLength(title) > config.maxBytes) {
          const reply = renderReply(config.replies.tooLong, userId, {
            title,
            maxBytes: config.maxBytes,
          })
          if (reply.length) return reply
          return
        }
      }

      const cooldownMs = config.cooldown * 1000
      const cooldownKey = `${session.bot.sid}\n${groupId}\n${userId}`
      if (cooldownMs > 0) {
        const last = cooldowns.get(cooldownKey)
        const elapsed = last !== undefined ? Date.now() - last : Infinity
        if (elapsed < cooldownMs) {
          const remain = Math.ceil((cooldownMs - elapsed) / 1000)
          const reply = renderReply(config.replies.cooldown, userId, { title, remain })
          if (reply.length) return reply
          return
        }
      }

      try {
        await setGroupSpecialTitle(session.bot, groupId, userId, title)
      } catch (error) {
        ownerCache.invalidate(session.bot, groupId)
        if (controller.signal.aborted) return
        const detail = describeError(error)
        logger.warn('群 %s：为成员 %s 设置头衔「%s」失败：%s', groupId, userId, title, detail)
        const reply = renderReply(config.replies.fail, userId, { title, error: detail })
        if (reply.length) return reply
        return
      }

      if (controller.signal.aborted) return
      if (cooldownMs > 0) recordCooldown(cooldownKey, Date.now(), cooldownMs)
      logger.info('群 %s：已为成员 %s %s', groupId, userId, title ? `设置头衔「${title}」` : '清除头衔')

      const template = title ? config.replies.success : config.replies.clear
      const reply = renderReply(template, userId, { title })
      if (reply.length) return reply
    })
}
