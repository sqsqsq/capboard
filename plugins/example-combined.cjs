// 示例：身份、通知、只读来源写在同一个插件文件里。配置只能指一个文件，三样用同一份 options，这里给来源单独留了一格。
// 内网的写法一样：身份、通知照旧，把 source 那一行换成自己的。
const gateway = require('./gateway-header.cjs');
const example = require('./example-source.cjs');

module.exports = {
  apiVersion: 2,
  identity: gateway.identity,
  notify: gateway.notify,
  source: (options, ctx) => example.source(options?.source, ctx),
};
