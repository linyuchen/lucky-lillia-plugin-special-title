import type { Bot, Session } from '@luckylillia-dev/plugin-sdk'

export const NTQQ_PLATFORM = 'ntqq'
export const GROUP_MEMBER_ROLE_OWNER = 4
export const OWNER_CACHE_TTL_MS = 30_000

const MAX_CACHED_GROUPS = 2048

interface NTQQGroupInfoLike {
  ownerUid?: string
  memberRole?: number
}

interface NTQQResultLike {
  errorCode?: number
  errorMsg?: string
}

interface NTQQInternalLike {
  groups?: {
    getGroup?(groupCode: number, forceUpdate: boolean): Promise<NTQQGroupInfoLike | undefined>
    setGroupMemberSpecialTitle?(groupCode: number, memberUid: string, specialTitle: string): Promise<NTQQResultLike | undefined>
  }
  users?: {
    getUidByUin?(uin: number, groupCode?: number): Promise<string>
  }
  getGroupMemberInfo?(params: Record<string, unknown>): Promise<{ role?: string } | undefined>
  setGroupSpecialTitle?(params: Record<string, unknown>): Promise<unknown>
}

interface RoleLike {
  id?: string
  name?: string
}

export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name
  return String(error)
}

/** Returns the QQ group ID only for an NTQQ group session (never DMs or other platforms). */
export function ntqqGroupId(session: Session): string | undefined {
  const { bot, isDirect, guildId, channelId } = session
  if (bot.platform === NTQQ_PLATFORM && !isDirect && guildId && guildId === channelId) {
    return guildId
  }
  return undefined
}

function parsePositiveSafeInt(value: string): number | undefined {
  if (!/^\d+$/.test(value)) return undefined
  const num = Number(value)
  return Number.isSafeInteger(num) && num > 0 ? num : undefined
}

function hasOwnerRole(roles?: readonly RoleLike[]): boolean {
  return !!roles?.some(role => {
    const value = role.name ?? role.id
    return value === 'owner' || role.id === String(GROUP_MEMBER_ROLE_OWNER)
  })
}

function ntqqInternal(bot: Bot): NTQQInternalLike | undefined {
  return bot.platform === NTQQ_PLATFORM ? bot.internal as NTQQInternalLike | undefined : undefined
}

async function queryIsGroupOwner(bot: Bot, groupId: string): Promise<boolean> {
  if (bot.platform !== NTQQ_PLATFORM) return false
  const internal = ntqqInternal(bot)
  const groupCode = parsePositiveSafeInt(groupId)

  if (internal?.groups?.getGroup && groupCode !== undefined) {
    const group = await internal.groups.getGroup(groupCode, true)
    if (group) {
      const selfUin = parsePositiveSafeInt(bot.selfId)
      if (group.ownerUid && internal.users?.getUidByUin && selfUin !== undefined) {
        const selfUid = await internal.users.getUidByUin(selfUin, groupCode)
        if (selfUid) return group.ownerUid === selfUid
      }
      if (typeof group.memberRole === 'number') {
        return group.memberRole === GROUP_MEMBER_ROLE_OWNER
      }
    }
  }

  if (typeof bot.getGuildMember === 'function') {
    const member = await bot.getGuildMember(groupId, bot.selfId)
    return hasOwnerRole(member?.roles)
  }

  if (typeof internal?.getGroupMemberInfo === 'function') {
    const member = await internal.getGroupMemberInfo({
      group_id: groupId,
      user_id: bot.selfId,
      no_cache: true,
    })
    return member?.role === 'owner'
  }

  return false
}

interface OwnerCacheEntry {
  isOwner: boolean
  at: number
}

/** Short-lived per-(bot, group) cache of whether the NTQQ bot account is the group owner. */
export class OwnerRoleCache {
  private readonly cache = new WeakMap<Bot, Map<string, OwnerCacheEntry>>()

  constructor(
    private readonly ttlMs = OWNER_CACHE_TTL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  async check(bot: Bot, groupId: string): Promise<boolean> {
    if (bot.platform !== NTQQ_PLATFORM) return false
    const byGroup = this.cache.get(bot)
    const cached = byGroup?.get(groupId)
    const current = this.now()
    if (cached && current - cached.at < this.ttlMs) {
      return cached.isOwner
    }

    const isOwner = await queryIsGroupOwner(bot, groupId)
    let target = this.cache.get(bot)
    if (!target) {
      target = new Map()
      this.cache.set(bot, target)
    }
    target.delete(groupId)
    target.set(groupId, { isOwner, at: this.now() })
    if (target.size > MAX_CACHED_GROUPS) {
      const oldest = target.keys().next().value
      if (oldest !== undefined) target.delete(oldest)
    }
    return isOwner
  }

  invalidate(bot: Bot, groupId: string): void {
    this.cache.get(bot)?.delete(groupId)
  }
}

/**
 * Sets a group member's special title via NTQQ's native `groups.setGroupMemberSpecialTitle` API
 * (falling back to the legacy `setGroupSpecialTitle` internal action on older NTQQ protocol builds).
 */
export async function setGroupSpecialTitle(
  bot: Bot,
  groupId: string,
  userId: string,
  title: string,
): Promise<void> {
  if (bot.platform !== NTQQ_PLATFORM) {
    throw new Error('仅支持 NTQQ 协议')
  }

  const internal = ntqqInternal(bot)
  const groupCode = parsePositiveSafeInt(groupId)
  const userUin = parsePositiveSafeInt(userId)

  if (
    internal?.groups?.setGroupMemberSpecialTitle
    && internal.users?.getUidByUin
    && groupCode !== undefined
    && userUin !== undefined
  ) {
    const uid = await internal.users.getUidByUin(userUin, groupCode)
    if (!uid) throw new Error('无法获取群成员 UID')
    const result = await internal.groups.setGroupMemberSpecialTitle(groupCode, uid, title)
    if (result && typeof result.errorCode === 'number' && result.errorCode !== 0) {
      throw new Error(result.errorMsg || `错误码 ${result.errorCode}`)
    }
    return
  }

  if (typeof internal?.setGroupSpecialTitle === 'function') {
    await internal.setGroupSpecialTitle({
      group_id: groupId,
      user_id: userId,
      special_title: title,
      duration: -1,
    })
    return
  }

  throw new Error('当前 NTQQ 账号未提供设置群头衔接口，请升级 NTQQ 协议插件')
}
