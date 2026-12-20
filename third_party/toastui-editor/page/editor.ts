import Editor from '../editor/src/index';

// The app loads this file with a script tag and reads window.toastui.Editor.
const page = window as any;

page.toastui = page.toastui || {};
page.toastui.Editor = Editor;
