// 旅行パックの JS を node で試すときに、部品（DSUI。app/pack-ui.js）を本物のまま読む。画面のイベントは使わないので空にする。
global.window ??= global;
global.addEventListener ??= () => {};
global.document ??= { addEventListener() {} };
// The pack's words go through tr() of the app; here they stay in Japanese
global.tr ??= (text, values = {}) => text.replace(/\{(\w+)\}/g, (token, key) => Object.hasOwn(values, key) ? values[key] : token);
require('../app/pack-ui.js');
