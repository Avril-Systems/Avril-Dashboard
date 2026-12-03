'use client';

/**
 * Adaptador WaaP 1.2 (human.tech). Es el proveedor principal por ahora.
 * Aislado aquí para que migrar a `@celomx/wallet-embed` no toque nada más.
 */

import type { Eip1193Provider, WalletSigner } from './types';

type WaapGlobal = Eip1193Provider & {
  isWaaP?: boolean;
  login?: () => Promise<unknown>;
  logout?: () => Promise<unknown>;
};

function getWaap(): WaapGlobal | null {
  if (typeof window === 'undefined') return null;
  const waap = (window as unknown as { waap?: WaapGlobal }).waap;
  return waap && typeof waap.request === 'function' ? waap : null;
}

export const waapSigner: WalletSigner = {
  id: 'waap',
  label: 'human.tech',
  isAvailable: () => getWaap() !== null,
  getAddress: async () => {
    const waap = getWaap();
    if (!waap) throw new Error('WaaP no está disponible en este navegador.');
    const accounts = await waap.request({ method: 'eth_requestAccounts' });
    const address = Array.isArray(accounts) ? String(accounts[0] ?? '') : '';
    if (!address) throw new Error('WaaP no devolvió una dirección.');
    return address.toLowerCase();
  },
  signMessage: async (address, message) => {
    const waap = getWaap();
    if (!waap) throw new Error('WaaP no está disponible en este navegador.');
    const signature = await waap.request({ method: 'personal_sign', params: [message, address] });
    if (typeof signature !== 'string' || !signature) {
      throw new Error('WaaP no devolvió una firma.');
    }
    return signature;
  },
};
