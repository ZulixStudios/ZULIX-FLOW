(window as any).zulix.on("splash", (p: any) => {
  document.getElementById("status")!.textContent = p.message;
  document.getElementById("bar")!.style.width = `${p.progress}%`;
  document.getElementById("version")!.textContent = `Version ${p.version}`;
});
export {};
