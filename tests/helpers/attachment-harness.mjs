import vm from 'node:vm';
import * as limits from '../../extension/lib/attachment-limits.mjs';
import { formatMessage } from '../../extension/lib/i18n.mjs';
import en from '../../extension/lib/locales/en.mjs';

const PIECES = Object.freeze([
  ['function addAttachments(', '\nfunction removeAttachment('],
  ['function currentAttachmentRoute(', '\nfunction renderAttachments('],
]);

export const englishText = (key, values) => formatMessage(en[key] ?? key, values);

export function installAttachmentHarness(context, source) {
  for (const [name, value] of Object.entries(limits)) context[name] ??= value;
  context.t ??= englishText;
  context.attachments ??= [];
  context.heldAttachmentIds ??= new Set();
  context.draftImagesReady ??= Promise.resolve();
  context.activeGroupProjection ??= null;
  context.activeGroupRuntime ??= null;
  context.activeDashboardWsConnection ??= null;
  context.pageAnnotationStack ??= [];
  context.pageCommentSendIds ??= null;
  context.pendingPageAnnotations ??= () => [];
  context.usesDashboardWsChatTransport ??= () => true;
  context.formatBytes ??= (bytes) => `${bytes} B`;
  context.renderAttachments ??= () => {};
  context.renderContextWindow ??= () => {};
  context.persistCurrentComposerDraft ??= () => {};
  context.keepLooseDraftImages ??= async () => {};
  context.showOperationToast ??= () => {};
  context.els ??= { input: { value: '' } };
  if (!vm.isContext(context)) vm.createContext(context);
  for (const [from, to] of PIECES) {
    const start = source.indexOf(from);
    const end = source.indexOf(to, start);
    if (start < 0 || end < start) throw new Error(`Missing attachment source: ${from}`);
    vm.runInContext(source.slice(start, end), context);
  }
  return context;
}
