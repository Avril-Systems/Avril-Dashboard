'use client';

import { createContext, useContext } from 'react';

const MessageIdContext = createContext<string | null>(null);

export function MessageIdProvider({ value, children }: { value: string | null; children: React.ReactNode }) {
  return <MessageIdContext.Provider value={value}>{children}</MessageIdContext.Provider>;
}

export function useMessageId(): string | null {
  return useContext(MessageIdContext);
}
