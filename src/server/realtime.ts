import { EventEmitter } from 'node:events';
import { getSupabaseAdmin } from './config.ts';

export type PublicRealtimeEventType =
  | 'schedule.updated'
  | 'announcement.updated'
  | 'result.published'
  | 'result.recalled'
  | 'penalty.updated'
  | 'template.updated';

export interface PublicRealtimePayload {
  type: PublicRealtimeEventType;
  entityId: string | null;
  updatedAt: string;
}

class RealtimeHub extends EventEmitter {
  async emitPublic(type: PublicRealtimeEventType, entityId: string | null = null): Promise<void> {
    const payload: PublicRealtimePayload = {
      type,
      entityId,
      updatedAt: new Date().toISOString(),
    };
    this.emit('public', payload);

    const supabase = getSupabaseAdmin();
    if (supabase) {
      // Write only public-safe event type and entity UUID (never private justifications)
      try {
        await supabase.from('public_realtime_events').insert({
          event_type: type,
          entity_id: entityId,
          updated_at: payload.updatedAt,
        });
      } catch {
        // Non-fatal: clients refetch on load/reconnect
      }
    }
  }
}

export const realtimeHub = new RealtimeHub();
realtimeHub.setMaxListeners(200);
