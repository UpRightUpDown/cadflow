export const transform = 'assembly.GBTUniqueMatrixTransformOccurrences';
export const dragStart = { measureDuringDragCall: null };
export const quoted = { 'measureDuringDragCall': null };
const measureDuringDragCall = 'unrelated';
export const computed = { [measureDuringDragCall]: null };
export const cast = { measureDuringDragCall: null as never };
declare const measure: () => void;
export const measured = { measureDuringDragCall: measure };
