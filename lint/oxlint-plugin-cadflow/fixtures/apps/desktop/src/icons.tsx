import { Plus, X } from 'lucide-react';

const icon = { className: 'size-4', strokeWidth: 1.75 };

export const bare = <Plus className="size-4" />;
export const heavy = <X strokeWidth={2} />;
export const fine = <Plus strokeWidth={1.75} />;
export const spread = <X {...icon} />;
