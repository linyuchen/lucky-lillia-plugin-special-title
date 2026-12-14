import { Schema } from '@luckylillia-dev/plugin-sdk'

export type BanWordMatchMode = 'chars' | 'substring'

export interface ReplyTemplates {
  success: string
  clear: string
  blocked: string
  tooLong: string
  cooldown: string
  notOwner: string
  fail: string
}

export interface Config {
  banWords: string[]
  matchMode: BanWordMatchMode
  maxBytes: number
  allowClear: boolean
  cooldown: number
  replies: ReplyTemplates
}

export const DEFAULT_BAN_WORDS: string[] = ['群主', '管理员']

export const Config: Schema<Config> = Schema.intersect([
  Schema.object({
    banWords: Schema.array(Schema.string())
      .default(DEFAULT_BAN_WORDS)
      .description('屏蔽词列表：头衔命中任一屏蔽词时拒绝设置（忽略大小写、全半角与不可见字符差异）。'),
    matchMode: Schema.union([
      Schema.const('chars' as const).description('字符全包含（防插字/倒序绕过，如屏蔽「群主」时也会拦截「群·主」「主群」）'),
      Schema.const('substring' as const).description('连续子串匹配（仅头衔包含完整屏蔽词时拦截）'),
    ]).role('radio').default('chars')
      .description('屏蔽词匹配方式。'),
  }).description('屏蔽词'),
  Schema.object({
    maxBytes: Schema.natural().default(18)
      .description('头衔最大 UTF-8 字节数（QQ 群头衔上限为 18 字节，即约 6 个汉字）；设为 0 表示不做本地长度校验。'),
    allowClear: Schema.boolean().default(false)
      .description('允许发送不带参数的「头衔」清空自己的群头衔。'),
    cooldown: Schema.natural().default(0)
      .description('同一成员在本群连续设置头衔的冷却秒数，0 表示不限制。'),
  }).description('规则'),
  Schema.object({
    replies: Schema.object({
      success: Schema.string().default('')
        .description('设置成功（留空不回复，QQ 群内通常会自动弹出获得头衔的系统提示）'),
      clear: Schema.string().default('已清除你的群头衔。')
        .description('清空头衔成功（仅在开启「允许清空」时生效）'),
      blocked: Schema.string().default('头衔包含屏蔽词，无法设置。')
        .description('命中屏蔽词'),
      tooLong: Schema.string().default('头衔过长，最多 {maxBytes} 字节（约 6 个汉字）。')
        .description('超出长度限制'),
      cooldown: Schema.string().default('头衔设置过于频繁，请在 {remain} 秒后再试。')
        .description('触发冷却限制（留空不回复）'),
      notOwner: Schema.string().default('')
        .description('机器人不是本群群主（留空则静默忽略，避免在非群主群里打扰）'),
      fail: Schema.string().default('设置头衔失败：{error}')
        .description('调用 NTQQ 接口失败'),
    }).description('回复文案，留空则不发送对应提示。支持占位符：{title} 头衔内容，{at} 艾特申请人，{maxBytes} 最大字节数，{remain} 冷却剩余秒数，{error} 错误原因'),
  }).description('回复提示'),
])
