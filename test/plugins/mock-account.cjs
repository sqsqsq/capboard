// 模拟公司账号的服务端插件（说明书 11.5 节，D-166）。只给外网自测用，不进发布包：
// 它让任何人自报工号，配进正式实例就等于没有认证。
// Cookie 名带端口（同选人模式的 capboard_user_{端口}）：同一台机器开几个实例不串登录
const cookieName = (request) => `capboard_mock_${request.socket?.localPort ?? ''}`;

function readCookie(request) {
  const prefix = `${cookieName(request)}=`;
  const part = request.headers.cookie?.split(';').map((value) => value.trim()).find((value) => value.startsWith(prefix));
  if (!part) return undefined;
  try {
    const params = new URLSearchParams(decodeURIComponent(part.slice(prefix.length)));
    const empNo = params.get('empNo');
    const name = params.get('name');
    return empNo ? (name ? { empNo, name } : { empNo }) : undefined;
  } catch { return undefined; }
}

function escape(text) {
  return text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
}

function home(response, cookie) {
  // 从 /api/v1/auth/callback 往上三级回到首页，网关子路径下也对
  response.writeHead(302, { Location: '../../../', 'Set-Cookie': cookie });
  response.end();
}

module.exports = {
  apiVersion: 2,
  identity() {
    return {
      async resolve(request) {
        const empNo = request.headers['x-mock-emp-no'];
        if (typeof empNo === 'string' && empNo) {
          const raw = request.headers['x-mock-name'];
          let name;
          try { name = typeof raw === 'string' && raw ? decodeURIComponent(raw) : undefined; }
          catch { name = undefined; }
          return name ? { empNo, name } : { empNo };
        }
        return readCookie(request);
      },
      loginMode() { return { kind: 'redirect', url: 'api/v1/auth/callback' }; },
      async callback(request, response) {
        const query = new URL(request.url ?? '/', 'http://localhost').searchParams;
        if (query.has('clear')) return home(response, `${cookieName(request)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
        const empNo = query.get('empNo')?.trim();
        if (empNo) {
          const name = query.get('name')?.trim();
          const value = new URLSearchParams(name ? { empNo, name } : { empNo }).toString();
          return home(response, `${cookieName(request)}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax`);
        }
        const current = readCookie(request);
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>模拟公司账号登录</title>
<body style="font-family:sans-serif;max-width:360px;margin:48px auto">
<h1 style="font-size:18px">模拟公司账号登录</h1>
<p style="color:#666">只给外网自测用。现在：${current ? escape(`${current.empNo}${current.name ? ` ${current.name}` : ''}`) : '没登录'}</p>
<form method="get">
<p><label>工号 <input name="empNo" required autofocus></label></p>
<p><label>姓名 <input name="name" placeholder="可空，测“账号没给姓名”"></label></p>
<p><button type="submit">登录</button></p>
</form>
<form method="get"><input type="hidden" name="clear" value="1"><button type="submit">清掉登录</button></form>
</body></html>`);
      },
    };
  },
  notify(_options, ctx) {
    const sent = [];
    return {
      sent,
      async send(notice) {
        sent.push(notice);
        ctx.log('mock-send', { kind: notice.kind, title: notice.title, to: notice.to.map((person) => person.empNo) });
      },
    };
  },
};
