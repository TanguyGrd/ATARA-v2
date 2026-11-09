// Defense in depth only. The container/OS boundary, not this mutable signal,
// denies the agent access to owner code, state, credentials and process memory.
if (Object.hasOwn(process.env, 'ATARA_AGENT_SANDBOX')) {
  process.stderr.write('OWNER_CONTEXT_REQUIRED\n');
  process.exit(1);
}
