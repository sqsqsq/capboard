export function checkNodeVersion(version: string, buildMajor: number):
  { ok: false; reason: string } | { ok: true; warning?: string } {
  const [major, minor] = version.split('.').map(Number);
  if (!(major > 22 || (major === 22 && minor >= 16))) {
    return { ok: false, reason: `需要 Node.js 22.16.0 或更新的版本，当前是 ${version}` };
  }
  if (major === buildMajor) return { ok: true };
  return {
    ok: true,
    warning: `提醒：当前 Node.js ${version}，发布包是用 Node.js ${buildMajor} 构建的。换了大版本，先在这台机器上跑一遍 verify，通过了再用。`,
  };
}
