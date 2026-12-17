import * as React from 'react';
import type { Me } from '@/lib/api';

// Who is looking at the console, so pages show only what that person may see and offer only what they may do.
const MeContext = React.createContext<Me | null>(null);
export const MeProvider = MeContext.Provider;
export const useMe = () => React.useContext(MeContext);

export const canSee = (me: Me | null, area: string) => Boolean(me && (me.role === 'owner' || (area !== 'system' && me.areas.includes(area))));
export const canAct = (me: Me | null, area: string) => Boolean(me && (me.role === 'owner' || (me.role === 'manager' && area !== 'system' && me.areas.includes(area))));
export const isOwner = (me: Me | null) => me?.role === 'owner';
