// The Claude logins (Rpc in protocol.d.ts).

export const methods = ({ accounts, threads }) => ({
  "account.refresh": async ({ configDir = null } = {}) => { await threads.ready; return { accounts: await accounts.refresh(configDir) }; },
});
