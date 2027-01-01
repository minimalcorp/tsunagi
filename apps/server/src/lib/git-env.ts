/**
 * サーバープロセスにはTTYが無いため、git/sshが認証情報を対話的に要求すると
 * リクエストがハングしてしまう。プロンプトを禁止して即座に失敗させる。
 */
const NON_INTERACTIVE_GIT_ENV: Record<string, string> = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
};

/** 親プロセスから継承した GIT_* / EDITOR 等は、サーバーの git 操作には不要なため除去する */
const BLOCKED_INHERITED_ENV = /^(GIT_|SSH_ASKPASS$|EDITOR$|PAGER$|PREFIX$)/i;

export function nonInteractiveGitEnv(): Record<string, string> {
  const inherited = Object.entries(process.env).filter(
    ([key, value]) => value !== undefined && !BLOCKED_INHERITED_ENV.test(key)
  ) as [string, string][];
  return { ...Object.fromEntries(inherited), ...NON_INTERACTIVE_GIT_ENV };
}
