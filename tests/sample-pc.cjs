// A fictional state of a PC for the guide photos (the PC screen reads the real computer otherwise).
const { day } = require("./sample-workspace.cjs");

function pcSample() {
  const app = (n, v, cpu, c) => ({ n, path: `/Applications/${n}.app`, v, cpu, c, quit: false });
  return {
    platform: "macos", errors: [], fetched_at: `${day(0)}T10:39:00+09:00`,
    mac: {
      cores: 10, cpu: 18.5, top_cpu: [{ n: "ブラウザ", v: 9.2 }, { n: "チャット", v: 4.1 }, { n: "DayShirube", v: 1.6 }, { n: "表計算", v: 0.8 }],
      top_mem: [{ n: "ブラウザ", v: 3400, c: 24 }, { n: "チャット", v: 1200, c: 6 }, { n: "表計算", v: 640, c: 2 }, { n: "DayShirube", v: 310, c: 3 }],
      mem_total: 16, mem_free: 5.2, mem_used: 10.8, mem_compressed: 1.4, pressure: "normal", swap_total: 2, swap_used: 0.3,
      power_source: "AC", battery: { charge: 86, charging: true, health: 94, cycles: 210 }, low_power: false, thermal: {},
      disk_total: 494, disk_free: 212, uptime_days: 3.4,
      apps: [app("ブラウザ", 3400, 9.2, 24), app("チャット", 1200, 4.1, 6), app("表計算", 640, 0.8, 2)],
    },
    ai: { groups: [{ n: "Claude Code", v: 420, c: 2, cpu: 1.2 }], mem: 420, c: 2 },
    advice: [{ level: "ok", text: "いまは落ち着いています。重くなったら「30 秒見張る」で原因をつかめます。", quit: [] }],
  };
}

module.exports = pcSample;
