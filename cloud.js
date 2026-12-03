// Cloud sync and Google sign-in (Firebase Auth + Firestore). Loaded by app.js only when
// firebase-config.js has a config. Exposes the same collection/doc calls as makeLocalDb().
//
// Data layout (households are ready for sharing; for now each person has their own):
//   users/{uid}                          { householdId, name, email }
//   households/{hid}                     { members: [uid, ...], owner, createdAt }
//   households/{hid}/items|products|eaten/{id}
//
// Firestore keeps a copy on the device (IndexedDB), so the app works offline and
// changes sync when the connection comes back.
const V = '13.3.0';
const SDK = 'https://www.gstatic.com/firebasejs/' + V + '/';

export async function startCloud(config) {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(SDK + 'firebase-app.js'),
    import(SDK + 'firebase-auth.js'),
    import(SDK + 'firebase-firestore.js')
  ]);
  const app = initializeApp(config);
  const auth = A.getAuth(app);
  let fs;
  try {
    fs = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) });
  } catch (e) {
    console.warn('Offline cache unavailable, using memory cache', e);
    fs = F.initializeFirestore(app, {});
  }
  if (config.emulatorHost) { // local testing with `firebase emulators:start`
    A.connectAuthEmulator(auth, 'http://' + config.emulatorHost + ':9099', { disableWarnings: true });
    F.connectFirestoreEmulator(fs, config.emulatorHost, 8080);
  }

  // Writes resolve right away (the local cache has them) instead of waiting for the server,
  // so saving works offline. Failures (e.g. permission) are logged.
  const fire = p => { p.catch(e => console.error('Sync write failed', e)); };
  const wrap = s => ({ id: s.id, exists: true, data: () => s.data() });

  async function getWithFallback(ref) {
    try { const c = await F.getDocFromCache(ref); if (c.exists()) return c; } catch (e) {}
    // Not cached: ask the server, but don't hang for long when the connection is poor.
    return Promise.race([
      F.getDoc(ref),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000))
    ]);
  }

  function makeDb(hid) {
    return { collection(name) {
      const col = F.collection(fs, 'households', hid, name);
      const mk = q => ({
        orderBy: (f, d) => mk(F.query(q, F.orderBy(f, d || 'asc'))),
        limit: n => mk(F.query(q, F.limit(n))),
        onSnapshot: (cb, err) => F.onSnapshot(q, { includeMetadataChanges: true },
          s => cb({ docs: s.docs.map(wrap), pending: s.metadata.hasPendingWrites, fromCache: s.metadata.fromCache }),
          err)
      });
      return Object.assign(mk(col), {
        add: async data => { const r = F.doc(col); fire(F.setDoc(r, data)); return { id: r.id }; },
        doc: id => {
          const r = F.doc(col, id);
          return {
            get: async () => { const s = await getWithFallback(r); return { exists: s.exists(), data: () => s.data() }; },
            set: async d => fire(F.setDoc(r, d)),
            update: async d => fire(F.updateDoc(r, d)),
            delete: async () => fire(F.deleteDoc(r))
          };
        }
      });
    } };
  }

  // Find this person's household, or create their own on first sign-in.
  async function ensureHousehold(user) {
    const uref = F.doc(fs, 'users', user.uid);
    const us = await F.getDoc(uref);
    if (us.exists() && us.data().householdId) return us.data().householdId;
    const hid = user.uid;
    const href = F.doc(fs, 'households', hid);
    const hs = await F.getDoc(href);
    if (!hs.exists()) await F.setDoc(href, { members: [user.uid], owner: user.uid, createdAt: F.serverTimestamp() });
    await F.setDoc(uref, { householdId: hid, name: user.displayName || '', email: user.email || '' }, { merge: true });
    return hid;
  }

  // Copy data kept on this device into the household. Ids are kept, so running it twice is harmless.
  async function importData(hid, data) {
    const ops = [];
    for (const name of ['items', 'eaten', 'products']) {
      for (const [id, v] of Object.entries(data[name] || {})) {
        if (v && typeof v === 'object') ops.push([F.doc(fs, 'households', hid, name, id), v, name === 'products']);
      }
    }
    for (let i = 0; i < ops.length; i += 400) {
      const b = F.writeBatch(fs);
      ops.slice(i, i + 400).forEach(([ref, v, merge]) => b.set(ref, v, merge ? { merge: true } : {}));
      await b.commit();
    }
    return ops.length;
  }

  async function signIn() {
    const provider = new A.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try { await A.signInWithPopup(auth, provider); }
    catch (e) {
      if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment')) {
        await A.signInWithRedirect(auth, provider);
      } else if (!(e && (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request'))) {
        throw e;
      }
    }
  }

  // Sign out and wipe the synced copy from this device, so the next person can't see it.
  async function signOut() {
    await A.signOut(auth);
    try { await F.terminate(fs); await F.clearIndexedDbPersistence(fs); } catch (e) { console.warn(e); }
  }

  A.getRedirectResult(auth).catch(e => console.error('Google sign-in failed', e));

  return {
    signIn, signOut, makeDb, ensureHousehold, importData,
    onUser: cb => A.onAuthStateChanged(auth, cb)
  };
}
