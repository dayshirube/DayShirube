// Use the DOMPurify that the page loads (app/vendor/purify.min.js), so it is kept current in one place.
export default {
  sanitize: (...args: any[]) => (window as any).DOMPurify.sanitize(...args),
};
