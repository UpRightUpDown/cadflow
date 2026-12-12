import { layerImports } from './layer-imports.ts';
import { noWedgingMessages } from './no-wedging-messages.ts';
import { onshapeOnlyInToolkit } from './onshape-only-in-toolkit.ts';
import { reasonedSuppression } from './reasoned-suppression.ts';

export default {
  meta: { name: 'cadflow' },
  rules: {
    'layer-imports': layerImports,
    'onshape-only-in-toolkit': onshapeOnlyInToolkit,
    'no-wedging-messages': noWedgingMessages,
    'reasoned-suppression': reasonedSuppression,
  },
};
