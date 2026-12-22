// Choose in a select as a person does. DSUI shows its own menu and keeps the real <select> hidden, so selectOption() waits forever.
//   await choose(dialog, "template", "決定の記録");   a value or a label, as with selectOption()
module.exports = async function choose(root, name, wanted) {
  const select = root.locator(`select[name="${name}"]`);
  const { id, value } = await select.evaluate((el, wanted) => ({ id: el.id,
    value: [...el.options].find((o) => o.value === wanted || o.label === wanted)?.value }), wanted);
  if (value === undefined) throw Error(`No option "${wanted}" in ${name}`);
  await root.locator(`#${id}-button`).click();
  await root.locator(`.open .ds-pick-opt[data-v="${value}"]`).click();
};
