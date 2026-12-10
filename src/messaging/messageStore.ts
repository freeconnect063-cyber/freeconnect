import { dbGet, dbGetByIndex, dbPut } from '../storage/db';
import { makeContactId } from '../contacts/contactStore';
import type { ChatMessage, DeliveryStatus } from '../types';

export async function listContactMessages(
  ownerUserId: string,
  peerUserId: string
): Promise<ChatMessage[]> {
  const contactId = makeContactId(ownerUserId, peerUserId);
  const all = await dbGetByIndex<ChatMessage>('messages', 'contactId', contactId);
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

export async function listAllUserMessages(ownerUserId: string): Promise<ChatMessage[]> {
  const all = await dbGetByIndex<ChatMessage>('messages', 'ownerUserId', ownerUserId);
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

export async function saveMessage(msg: ChatMessage): Promise<void> {
  await dbPut('messages', msg);
}

export async function updateMessageStatus(
  messageId: string,
  status: DeliveryStatus,
  timestamp?: number
): Promise<ChatMessage | undefined> {
  const msg = await dbGet<ChatMessage>('messages', messageId);
  if (!msg) return undefined;
  const updated: ChatMessage = {
    ...msg,
    status,
    deliveredAt: status === 'delivered' ? (timestamp ?? Date.now()) : msg.deliveredAt,
    readAt: status === 'read' ? (timestamp ?? Date.now()) : msg.readAt,
  };
  await dbPut('messages', updated);
  return updated;
}

export async function listQueuedMessagesForPeer(
  ownerUserId: string,
  peerUserId: string
): Promise<ChatMessage[]> {
  const msgs = await listContactMessages(ownerUserId, peerUserId);
  return msgs.filter((m) => m.senderUserId === ownerUserId && m.status === 'queued');
}
