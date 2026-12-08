import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { UserStateProvider, useUserState } from '@/lib/UserStateContext';
import Home from '@/pages/Home';
import LoginPage from '@/pages/Login';

const StateGate = ({ children }) => {
  const { ready } = useUserState();
  if (!ready) {
    return (
      <div className="boot-screen">
        <div className="boot-spinner" />
      </div>
    );
  }
  return children;
};

const Index = () => {
  const [auth, setAuth] = useState({ status: 'loading', userId: null });

  useEffect(() => {
    let cancelled = false;
    api
      .session()
      .then((payload) => {
        if (!cancelled) setAuth({ status: 'ready', userId: payload?.userId || null });
      })
      .catch(() => {
        if (!cancelled) setAuth({ status: 'ready', userId: null });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (auth.status === 'loading') {
    return (
      <div className="boot-screen">
        <div className="boot-spinner" />
      </div>
    );
  }

  if (!auth.userId) {
    return <LoginPage onAuthenticated={(userId) => setAuth({ status: 'ready', userId })} />;
  }

  return (
    <UserStateProvider
      userId={auth.userId}
      onUnauthorized={() => setAuth({ status: 'ready', userId: null })}
    >
      <StateGate>
        <Home onLogout={() => setAuth({ status: 'ready', userId: null })} />
      </StateGate>
    </UserStateProvider>
  );
};

export default Index;
