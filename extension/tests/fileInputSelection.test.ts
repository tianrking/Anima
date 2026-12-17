import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inputAcceptsFile, prioritizeChatGptFileInputs } from '../src/content/adapters/fileInputSelection.ts';

test('file picker accept matching covers unrestricted, MIME, wildcard and extensions', () => {
  assert.equal(inputAcceptsFile('', {name:'debug.zip', type:'application/zip'}), true);
  assert.equal(inputAcceptsFile('image/*', {name:'debug.zip', type:'application/zip'}), false);
  assert.equal(inputAcceptsFile('image/*,video/*', {name:'image.webp', type:'image/webp'}), true);
  assert.equal(inputAcceptsFile('.PDF, .docx', {name:'DATA.PDF', type:'application/octet-stream'}), true);
  assert.equal(inputAcceptsFile('application/pdf', {name:'data.pdf', type:'application/pdf'}), true);
  assert.equal(inputAcceptsFile('application/pdf', {name:'data.zip', type:'application/zip'}), false);
});

test('ChatGPT routes general files to Attach files, images to Attach photos', () => {
  const pdf = prioritizeChatGptFileInputs({name:'a.pdf', type:'application/pdf'});
  const img = prioritizeChatGptFileInputs({name:'a.png', type:'image/png'});
  const video = prioritizeChatGptFileInputs({name:'a.mp4', type:'video/mp4'});
  assert.match(pdf[0]!, /Attach files/);
  assert.match(img[0]!, /Attach photos/);
  assert.match(video[0]!, /Attach photos or videos/);
});
