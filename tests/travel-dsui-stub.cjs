// 旅行パックの JS を node で試すときに、部品（DSUI。app/pack-ui.js）を本物のまま読む。画面のイベントは使わないので空にする。
global.window ??= global;
global.addEventListener ??= () => {};
global.document ??= { addEventListener() {} };
require('../app/pack-ui.js');
