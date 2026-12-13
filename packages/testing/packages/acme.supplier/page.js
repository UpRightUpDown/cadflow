// Acme supplier, an example package. As its code starts in each tab, before Onshape has opened the
// document, it asks for a Supplier row after Depth in every Extrude dialog and keeps what is typed
// there for each feature. It colours the labels of Extrude's dialogs through the names cadflow gives
// a dialog's parts, so the stylesheet does not break when Onshape renames its own.
const { React, ui } = cadflow.screen;
const h = React.createElement;

// What is typed for each feature, by its id, and what each row showed as it opened, for the scenario.
globalThis.kept = new Map();
globalThis.shown = [];

const supplier = cadflow.screen.dialogRow({ feature: 'extrude', after: 'depth' }, (dialog) => {
  const value = globalThis.kept.get(dialog.featureId) ?? '';
  globalThis.shown.push({ featureId: dialog.featureId, value });
  return h(
    'label',
    { className: 'flex items-center justify-between gap-2 text-xs' },
    'Supplier',
    h(ui.Input, {
      value,
      placeholder: 'None',
      'aria-label': 'Supplier',
      onChange: (event) => {
        globalThis.kept.set(dialog.featureId, event.target.value);
        supplier.render();
      },
    }),
  );
});

cadflow.screen.css(':--dialog(extrude) :--label { color: #d97706 !important; }');
