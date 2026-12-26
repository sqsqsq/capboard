/** 示例插件是给人照着写的普通 .cjs，没有类型。读进来当不认识的东西，由 loadSource 查过再用。 */
declare module '*.cjs' {
  const plugin: Record<string, unknown>;
  export default plugin;
}
