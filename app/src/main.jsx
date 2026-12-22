import { StrictMode, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { NoirZcashWalletAdapter } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import { WalletProvider } from '@rhea-finance/zcash-wallet-adapter/react';
import { WalletStore } from '@rhea-finance/zcash-wallet-adapter/core';
import App from './App.jsx';
import './styles.css';

function Root() {
  const adapters = useMemo(() => [new NoirZcashWalletAdapter({ network: 'mainnet' })], []);
  const store = useMemo(() => new WalletStore({ storageKey: 'shadezec:noir:lastConnectedWallet' }), []);
  return <WalletProvider adapters={adapters} store={store} autoConnect>
    <StrictMode><App noirAdapter={adapters[0]}/></StrictMode>
  </WalletProvider>;
}

createRoot(document.getElementById('root')).render(<Root />);
