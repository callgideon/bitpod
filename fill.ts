// Fills ${BITLOOPS_SERVER}, and its origin as ${BITLOOPS_ORIGIN}, in the template's files when a release serves them. Only an https address is
// accepted: the key goes to it as a bearer token (kb on bitpod#14).
export function fillServer(text: string, server: string): string {
  const u = new URL(server);
  if (u.protocol !== "https:" || u.username || u.password) throw new Error("the server address must be https, with no user or password");
  return text.replaceAll("${BITLOOPS_ORIGIN}", u.origin).replaceAll("${BITLOOPS_SERVER}", u.origin + (u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "")));
}
