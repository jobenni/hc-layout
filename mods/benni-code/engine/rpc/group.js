// Groups of threads (Rpc in protocol.d.ts).

export const methods = ({ threads }) => {
  const { groups } = threads;
  const once = (action, answer = (value) => value) => async (params) => { await threads.ready; return answer(await action(params)); };
  const nothing = () => null;
  return {
    "group.create": once((params) => groups.create(params)),
    "group.join": once((params) => groups.join(params), nothing),
    "group.leave": once((params) => groups.leave(params), nothing),
    "group.rename": once((params) => groups.rename(params)),
  };
};
