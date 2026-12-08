const { validateHeaderName } = require('node:http');

module.exports = {
  apiVersion: 1,
  identity(options) {
    const header = typeof options?.header === 'string' ? options.header.trim().toLowerCase() : '';
    const loginUrl = options?.loginUrl;
    if (!header) throw new Error('options.header 没填');
    if (typeof loginUrl !== 'string' || !loginUrl.trim()) throw new Error('options.loginUrl 没填');
    validateHeaderName(header);
    return {
      async resolve(request, people) {
        const empNo = request.headers[header];
        return typeof empNo === 'string' && empNo ? people.find((person) => person.empNo === empNo) : undefined;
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
