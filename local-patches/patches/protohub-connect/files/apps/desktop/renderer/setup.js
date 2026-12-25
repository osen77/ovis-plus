// [local patch: protohub-connect] main (src/protohub.ts) does the work; this draws where it is
const setup = window.ovisSetup;
const NAMES = { signIn: "登录 ProtoHub", install: "安装 OMP", configure: "写入模型和密钥", check: "检查连接", phCli: "安装 ph-cli" };
const DOING = { signIn: "在浏览器里点允许", install: "正在下载，几分钟", configure: "", check: "", phCli: "" };
// ph-cli has no Windows build
if (navigator.userAgent.includes("Windows")) delete NAMES.phCli;
const el = (id) => document.getElementById(id);

for (const step of Object.keys(NAMES)) {
  const item = document.createElement("li");
  item.dataset.step = step;
  for (const name of ["mark", "name", "state"]) {
    const part = document.createElement("span");
    part.className = name;
    item.append(part);
  }
  item.children[0].setAttribute("aria-hidden", "true");
  item.children[1].textContent = NAMES[step];
  el("steps").append(item);
}

function show(state) {
  const running = state.step !== null && state.error === null;
  const started = state.step !== null || state.finished;
  el("title").textContent = state.finished ? "可以用了" : running ? "正在准备" : state.error ? "没有完成" : "登录后自动装好，直接能用";
  el("steps").hidden = !started;
  for (const item of el("steps").children) {
    const step = item.dataset.step;
    const now = step === state.step;
    item.dataset.state = state.done.includes(step) ? "ok" : !now ? "waiting" : state.error ? "failed" : "pending";
    item.children[2].textContent = step === "signIn" && state.done.includes(step) ? state.username : now && running ? DOING[step] : "";
  }
  const [sentence, ...rest] = (state.error ?? "").split("\n");
  el("error").textContent = sentence;
  el("error").hidden = !state.error;
  el("detail").textContent = rest.join("\n").trim();
  el("detail").hidden = el("detail").textContent === "";
  // signing in may be started over while it waits: the browser tab may have been closed
  const waiting = running && state.step === "signIn";
  el("go").textContent = waiting ? "重新打开浏览器" : state.error ? "重试" : "登录 ProtoHub";
  el("go").hidden = (running && !waiting) || state.finished;
  el("skip").hidden = (running && !waiting) || state.finished;
}

el("go").addEventListener("click", () => setup.start());
el("skip").addEventListener("click", () => setup.skip());
setup.onState(show);
void setup.state().then(show);
