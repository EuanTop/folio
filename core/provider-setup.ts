export const PROVIDER_SETUP = {
  easyscholar: {
    name: 'easyScholar',
    url: 'https://www.easyscholar.cc/console/user/open',
    action: '前往 easyScholar 获取密钥',
    label: 'easyScholar 开放接口密钥',
    placeholder: '粘贴 Secret Key',
    submit: '验证并补齐指标',
    steps: [
      '登录或注册 easyScholar，进入“用户信息 → 开放接口”。',
      '复制 Secret Key，返回这里验证。',
    ],
  },
} as const;
export type SetupProvider = keyof typeof PROVIDER_SETUP;
