// Synthetic handoff fixture for the local rollback rehearsal.
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { api, createSwimmingSession, linkSwimmingClasses, seedSwimmingStaff } from './schema-qa/new-schema-qa.mjs';
const { supervisor, instructor } = await seedSwimmingStaff('rollback-handoff');
const session = await createSwimmingSession(supervisor, {year:2041, start_date:'2041-01-01', end_date:'2041-03-31'});
await linkSwimmingClasses(supervisor, session, instructor, [{code:'RB101',start_time:'09:00',end_time:'09:30'}]);
const { classes } = await api(supervisor, `/api/sessions/current/${session.id}`);
const handoff = await api(supervisor, '/api/handoffs', {method:'POST',body:{session_id:session.id,class_ids:[classes[0].id],recipient_account_id:instructor.id,field_scope:'roster_names'}}, 201);
const key = await webcrypto.subtle.importKey('raw', Buffer.from(handoff.content_key,'base64'), 'AES-GCM', false, ['encrypt']);
const iv = webcrypto.getRandomValues(new Uint8Array(12));
const cipher = await webcrypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(handoff.handoff_id)}, key, new TextEncoder().encode(JSON.stringify({name:'Synthetic'})));
await api(supervisor, `/api/handoffs/${handoff.handoff_id}/content`, {method:'PUT',body:{ciphertext:Buffer.concat([Buffer.from(iv),Buffer.from(cipher)]).toString('base64')}}, 204);
assert.ok(handoff.handoff_id);
console.log('PASS synthetic handoff created with encrypted content');
