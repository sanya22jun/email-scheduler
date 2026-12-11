import { z } from 'zod';

/** A sending identity as the browser sees it. Never contains SMTP credentials. */
export const senderDtoSchema = z.object({
  id: z.string(),
  label: z.string(),
  fromEmail: z.string(),
});

/** GET /api/senders */
export const listSendersResponseSchema = z.object({
  senders: z.array(senderDtoSchema),
});

export type SenderDto = z.infer<typeof senderDtoSchema>;
export type ListSendersResponse = z.infer<typeof listSendersResponseSchema>;
