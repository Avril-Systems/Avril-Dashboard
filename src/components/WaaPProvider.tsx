'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  clearWalletSession,
  fetchWalletSession,
  type WalletSession,
} from '@/src/lib/establishWalletSession';
import { markWaapUnavailable } from '@/src/lib/wallet/waapSigner';

type WaaPContextType = {
  address: string | null;
  walletSession: WalletSession | null;
  isReady: boolean;
  isAuthenticated: boolean;
  login: () => Promise<void>;
  logout: () => Promise<void>;
  refreshWalletSession: () => Promise<WalletSession | null>;
};

const WaaPContext = createContext<WaaPContextType>({
  address: null,
  walletSession: null,
  isReady: false,
  isAuthenticated: false,
  login: async () => {},
  logout: async () => {},
  refreshWalletSession: async () => null,
});

export function useWaaP() {
  return useContext(WaaPContext);
}

export default function WaaPProvider({ children }: { children: React.ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [walletSession, setWalletSession] = useState<WalletSession | null>(null);
  const [waapReady, setWaapReady] = useState(false);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const walletConnectProjectId = process.env.NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID || '';

  const refreshWalletSession = useCallback(async () => {
    const session = await fetchWalletSession();
    setWalletSession(session);
    if (session?.address) {
      setAddress((prev) => prev || session.address);
    }
    return session;
  }, []);

  useEffect(() => {
    void refreshWalletSession().finally(() => setSessionLoaded(true));
  }, [refreshWalletSession]);

  useEffect(() => {
    let mounted = true;
    let removeListener: (() => void) | undefined;

    async function boot() {
      try {
        const { initWaaP } = await import('@human.tech/waap-sdk');

        initWaaP({
          config: {
            authenticationMethods: ['wallet', 'social'],
            allowedSocials: ['google'],
            styles: { darkMode: true },
          },
          project: {
            name: 'Avril Dashboard',
            logo: process.env.NEXT_PUBLIC_WAAP_LOGO || '',
          },
          useStaging: false,
          walletConnectProjectId: walletConnectProjectId || undefined,
        } as any);

        const onAccountsChanged = (accounts: string[]) => {
          const addr = Array.isArray(accounts) ? accounts[0] : null;
          setAddress(addr ? String(addr).toLowerCase() : null);
        };
        window.waap?.on?.('accountsChanged', onAccountsChanged);
        removeListener = () => window.waap?.removeListener?.('accountsChanged', onAccountsChanged);
      } catch {
        if (mounted) setAddress(null);
      } finally {
        if (mounted) setWaapReady(true);
      }
    }

    void boot();

    return () => {
      mounted = false;
      removeListener?.();
    };
  }, [walletConnectProjectId]);

  const ctx = useMemo<WaaPContextType>(() => {
    const sessionAddress = walletSession?.address?.toLowerCase() || '';
    const clientAddress = (address || '').toLowerCase();
    const effectiveAddress = clientAddress || sessionAddress || null;
    const isAuthenticated = Boolean(effectiveAddress);

    return {
      address: effectiveAddress,
      walletSession,
      isReady: waapReady && sessionLoaded,
      isAuthenticated,
      refreshWalletSession,
      login: async () => {
        const injected = (window as Window & {
          ethereum?: { request: (args: { method: string }) => Promise<unknown> };
        }).ethereum;
        let waapError: unknown = null;

        // En local, WaaP suele quedar bloqueado por el iframe cross-origin.
        // Si hay una wallet inyectada, es la vía más confiable para desarrollo.
        if (process.env.NODE_ENV !== 'production' && injected?.request) {
          try {
            const accounts = await injected.request({ method: 'eth_requestAccounts' });
            const addr = Array.isArray(accounts) ? String(accounts[0] || '').toLowerCase() : '';
            if (addr) {
              markWaapUnavailable();
              setAddress(addr);
              return;
            }
          } catch {
            // Se intenta WaaP como respaldo.
          }
        }

        const withTimeout = <T,>(promise: Promise<T>, ms: number, message: string): Promise<T> => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          return Promise.race([
            promise,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error(message)), ms);
            }),
          ]).finally(() => {
            if (timer) clearTimeout(timer);
          }) as Promise<T>;
        };

        if (window.waap?.login) {
          try {
            await withTimeout(Promise.resolve(window.waap.login()), 12_000, 'WaaP no respondió a tiempo.');
            const accounts = await withTimeout(
              Promise.resolve(window.waap.request?.({ method: 'eth_requestAccounts' })),
              8_000,
              'WaaP no devolvió cuentas a tiempo.',
            );
            const addr = Array.isArray(accounts) ? String(accounts[0] || '').toLowerCase() : '';
            if (addr) {
              setAddress(addr);
              return;
            }
            waapError = new Error('WaaP no devolvió una dirección.');
            markWaapUnavailable();
          } catch (error) {
            waapError = error;
            markWaapUnavailable();
          }
        }

        // Fallback local: si WaaP no responde, usar la wallet inyectada.
        if (injected?.request) {
          try {
            const accounts = await injected.request({ method: 'eth_requestAccounts' });
            const addr = Array.isArray(accounts) ? String(accounts[0] || '').toLowerCase() : '';
            if (addr) {
              setAddress(addr);
              return;
            }
            throw new Error('La wallet inyectada no devolvió una dirección.');
          } catch (injectedError) {
            setAddress(null);
            const reason = injectedError instanceof Error ? injectedError.message : String(injectedError);
            throw new Error(`No se pudo conectar la wallet: ${reason}`);
          }
        }

        setAddress(null);
        const reason = waapError instanceof Error ? waapError.message : String(waapError ?? 'WaaP no respondió');
        throw new Error(
          `WaaP no respondió (${reason}) y no hay wallet inyectada. Instalá MetaMask o recargá la página e intentá de nuevo.`,
        );
      },
      logout: async () => {
        await clearWalletSession();
        await window.waap?.logout?.();
        setAddress(null);
        setWalletSession(null);
      },
    };
  }, [address, walletSession, waapReady, sessionLoaded, refreshWalletSession]);

  return <WaaPContext.Provider value={ctx}>{children}</WaaPContext.Provider>;
}
