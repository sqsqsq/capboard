const { validateHeaderName } = require('node:http');

module.exports = {
  apiVersion: 2,
  identity(options, ctx) {
    const header = typeof options?.header === 'string' ? options.header.trim().toLowerCase() : '';
    const nameHeader = typeof options?.nameHeader === 'string' ? options.nameHeader.trim().toLowerCase() : '';
    const loginUrl = options?.loginUrl;
    if (!header) throw new Error('options.header 没填');
    if (typeof loginUrl !== 'string' || !loginUrl.trim()) throw new Error('options.loginUrl 没填');
    validateHeaderName(header);
    if (nameHeader) validateHeaderName(nameHeader);
    return {
      async resolve(request) {
        const empNo = request.headers[header];
        if (typeof empNo !== 'string' || !empNo) return undefined;
        const raw = nameHeader ? request.headers[nameHeader] : undefined;
        if (typeof raw !== 'string' || !raw) return { empNo };
        // 姓名请求头按百分号编码解；网关用别的编码的，复制一份改这一行
        let name;
        try { name = decodeURIComponent(raw).trim(); }
        catch {
          ctx.log('gateway-name-error', { header: nameHeader, value: raw });
          return { empNo };
        }
        return name ? { empNo, name } : { empNo };
      },
      loginMode() { return { kind: 'redirect', url: loginUrl }; },
    };
  },
  notify(_options, ctx) {
    return {
      async send({ to, kind, title, link }) {
        ctx.log('gateway-notification', { to: to.map((person) => person.empNo), kind, title, link });
      },
    };
  },
};
