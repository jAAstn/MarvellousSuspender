// @ts-check
// The per-browser-session id lives in chrome.storage.session and cannot change while a
// context lives. It used to be exported by gsSession.js; gsIndexedDb imported gsSession
// only for this, which pulled tgs.js into every suspended tab document. The memo lives
// here now, and gsSession delegates to it so both modules share one value per context.
import { gsStorage } from './gsStorage.js';
import { gsUtils } from './gsUtils.js';

let _memoSessionId = null;

export async function getSessionId() {
  if (_memoSessionId) return _memoSessionId;
  let gsSessionId = await gsStorage.getStorageJSON('session', 'gsSessionId');
  if (!gsSessionId) {
    gsSessionId = `${Date.now()}`;
    await gsStorage.saveStorage('session', 'gsSessionId', gsSessionId);
    gsUtils.log('gsSession', 'gsSessionId', gsSessionId);
  }
  _memoSessionId = gsSessionId;
  return gsSessionId;
}
