export const STYLES = `
:root{--bg:#f7f7f5;--panel:#fff;--ink:#1d1d1b;--muted:#6b6b66;--line:#e3e2dd;--dep:#2f6f8f;--warn:#c98a1b;--err:#c4382f;--hl:#eef4f7;--diag:#ecebe6;
font:14px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:var(--bg)}
@media (prefers-color-scheme:dark){:root{--bg:#141413;--panel:#1d1d1b;--ink:#ecebe6;--muted:#9a9993;--line:#33322f;--dep:#6fb3d4;--warn:#e0a743;--err:#ee6a5f;--hl:#23292c;--diag:#2a2a27}}
*{box-sizing:border-box}body{margin:0}
header{display:flex;flex-wrap:wrap;gap:12px 32px;align-items:center;justify-content:space-between;padding:16px 24px;border-bottom:1px solid var(--line);background:var(--panel)}
.brand{display:flex;align-items:center;gap:10px}.brand h1{font-size:17px;margin:0;font-weight:600}
.mark{width:3px;height:22px;background:var(--ink);position:relative}.mark:after{content:"";position:absolute;left:-4px;bottom:-6px;width:11px;height:8px;background:var(--ink);clip-path:polygon(50% 100%,0 0,100% 0)}
.stats{display:flex;gap:20px;flex-wrap:wrap}.stat b{display:block;font-size:18px;font-variant-numeric:tabular-nums}.stat span{color:var(--muted);font-size:12px}
.stat.err b{color:var(--err)}.stat.warn b{color:var(--warn)}
main{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:16px;padding:16px 24px}
@media (max-width:1000px){main{grid-template-columns:1fr}}
.matrix-wrap,.panel{background:var(--panel);border:1px solid var(--line);border-radius:8px}
.matrix-wrap{padding:12px 16px;min-width:0}.panel{padding:12px 16px;margin-bottom:16px}
.panel h2{font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);margin:0 0 8px}
.toolbar{display:flex;gap:16px;align-items:center;flex-wrap:wrap}
.toolbar input[type=search]{padding:6px 10px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink);min-width:220px}
.legend{color:var(--muted);font-size:12px;display:flex;gap:6px;align-items:center}.sw{display:inline-block;width:10px;height:10px;border-radius:2px;margin-left:8px}
.sw.dep{background:var(--dep)}.sw.warn{background:var(--warn)}.sw.err{background:var(--err)}
.hint{color:var(--muted);font-size:12px;margin:8px 0}
.scroller{overflow:auto;max-height:calc(100vh - 210px)}
table{border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{border:1px solid var(--line);text-align:center;padding:0;width:28px;height:26px;min-width:28px;font-size:12px}
thead th{position:sticky;top:0;background:var(--panel);z-index:2;color:var(--muted);font-weight:500}
th.name{position:sticky;left:0;background:var(--panel);z-index:1;text-align:left;padding:0 8px;white-space:nowrap;font-weight:500;width:auto;max-width:320px;overflow:hidden;text-overflow:ellipsis}
thead th.name{z-index:3}
th.idx{position:sticky;left:var(--namew,200px);background:var(--panel);z-index:1;color:var(--muted);font-weight:400}
td.diag{background:var(--diag)}
td.dep{cursor:pointer;color:#fff;font-weight:600}
td.dep.warn{background:var(--warn)!important}td.dep.err{background:var(--err)!important}
td.below:not(.warn):not(.err){outline:2px solid var(--warn);outline-offset:-2px}
tr.hl th,tr.hl td,td.hlc{box-shadow:inset 0 0 0 999px var(--hl)}tr.hl td.dep,td.hlc.dep{box-shadow:none}
td.sel{outline:2px solid var(--ink)!important;outline-offset:-2px}
.muted{color:var(--muted)}
.vlist{list-style:none;margin:0;padding:0;max-height:50vh;overflow:auto}
.vlist li{padding:8px 0;border-top:1px solid var(--line);cursor:pointer}.vlist li:first-child{border-top:0}
.tag{display:inline-block;font-size:11px;font-weight:600;padding:1px 6px;border-radius:4px;color:#fff;margin-right:6px;text-transform:uppercase}
.tag.error{background:var(--err)}.tag.warn{background:var(--warn)}
.edges{list-style:none;padding:0;margin:8px 0 0;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;max-height:60vh;overflow:auto}
.edges li{padding:2px 0;word-break:break-all}.edges .arrow{color:var(--muted)}
.reason{font-style:italic;color:var(--muted)}
.live{font-size:12px;color:var(--muted)}
`;
