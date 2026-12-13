import { layerImports } from './layer-imports.ts';
import { noWedgingMessages } from './no-wedging-messages.ts';
import { iconStroke } from './icon-stroke.ts';
import { noBarrelFiles } from './no-barrel-files.ts';
import { noFakeInput } from './no-fake-input.ts';
import { noWaitInTests } from './no-wait-in-tests.ts';
import { onshapeOnlyInToolkit } from './onshape-only-in-toolkit.ts';
import { tokensOnly } from './tokens-only.ts';
import { tooltipsFromUi } from './tooltips-from-ui.ts';
import { reasonedSuppression } from './reasoned-suppression.ts';

export default {
  meta: { name: 'cadflow' },
  rules: {
    'layer-imports': layerImports,
    'onshape-only-in-toolkit': onshapeOnlyInToolkit,
    'no-wedging-messages': noWedgingMessages,
    'tokens-only': tokensOnly,
    'tooltips-from-ui': tooltipsFromUi,
    'icon-stroke': iconStroke,
    'no-barrel-files': noBarrelFiles,
    'no-fake-input': noFakeInput,
    'no-wait-in-tests': noWaitInTests,
    'reasoned-suppression': reasonedSuppression,
  },
};
