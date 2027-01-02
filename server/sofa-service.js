import { startRoomDialogue } from './room-dialogue.js';
import { createHostessAgent } from './hostess-agent.js';
import { createCompanionAgent } from './companion-agent.js';
import { hostessWindow, hostessPolicy, recentSolo, requestedActivity, sofaWindow, voiceSeat } from '../src/sofa.js';
import { introductions, guestTitle, toastLines } from '../src/lounge-program.js';
import { offerDialogue, offerChoice } from './offer-dialogue.js';

// A provider owns one private stream, never a room broadcast or a command receipt.
export function createSofaService(provider) {
  if (!provider) return null;
  const active = new Map();
  const stages = new Map();
  let blocked;
  const observers = new Set();
  const status = () => ({type:'chat.available', blocked});
  function stop(client, reason) {
    const call = active.get(client.guestId);
    if (call?.client !== client) return;
    active.delete(client.guestId);
    call.release?.(reason);
    call.agent?.close();
    clearTimeout(call.idle);
    clearTimeout(call.timer);
    clearTimeout(call.limit);
    call.stream?.close();
    if (reason) call.reply({type:'chat.end', session:call.session, reason});
  }
  function allowed(snapshot, call) {
    if (call.valid) return call.valid(snapshot);
    if (call.hostess) return hostessWindow(snapshot,snapshot.serverTime,call.offerAt);
    if (call.offerAt !== undefined) {
      const {self,serverTime} = snapshot;
      return Number.isSafeInteger(call.offerAt) && self.journey === 'seated' && !self.companionId &&
        self.castOffer?.startsAt === call.offerAt && serverTime >= call.offerAt;
    }
    const seat = call.afterGreeting ? voiceSeat(snapshot,snapshot.serverTime,call.voicedToast && call.waiting)
      : sofaWindow(snapshot,snapshot.serverTime);
    return seat && (call.afterGreeting || seat.phase === 'chat') && seat.id === call.round && seat.speaker === call.speaker &&
      Object.hasOwn(introductions, seat.speaker);
  }
  return {
    status,
    observe(reply) {
      observers.add(reply);
      reply(status());
      return () => observers.delete(reply);
    },
    stop,
    inPrivateCall(client) {
      const call=active.get(client.guestId);
      return call?.client===client && !call.public;
    },
    revoke(client) {
      if (active.get(client.guestId)?.valid) stop(client,'seat');
    },
    update(client, snapshot) {
      const call = active.get(client.guestId);
      if (call?.client !== client) return;
      const activity = call.resumeActions && requestedActivity(snapshot,call.round,call.speaker);
      if (activity && (call.startingAction || call.activity?.id === activity.id)) {
        if (!call.activity) call.pause(activity.endsAt - snapshot.serverTime);
        call.activity = {id:activity.id, endsAt:activity.endsAt};
        return;
      }
      if (!allowed(snapshot,call) || (call.activity && (snapshot.self.actionReturn ?? snapshot.self.soloReturn)?.endedAt !== call.activity.endsAt))
        stop(client,'seat');
    },
    signal(client, message, snapshot, reply, current, operations) {
      const {session, type, round, audio} = message;
      const existing = active.get(client.guestId);
      if (type !== 'chat.start') {
        if (existing?.client !== client || existing.session !== session) return;
        if (type === 'chat.stop') return stop(client);
        if (existing.activity) {
          // Ignore queued audio and playback receipts until the foreground
          // client has actually processed the return snapshot.
          if (type === 'chat.resume' && message.actionId === existing.activity.id) existing.resume();
          return;
        }
        if (type === 'chat.listen') {
          if (existing.ready && existing.waiting) {
            if (existing.hostess && (!existing.greeted || message.greetingPlayed !== true)) return stop(client,'seat');
            existing.waiting = false;
            if (!current() || !allowed(snapshot(), existing)) return stop(client,'seat');
            existing.open(message.greetingPlayed === true);
          }
          return;
        }
        if (existing.waiting) return;
        if (type === 'chat.played') {
          if (existing.awaiting && message.turn === existing.turn) existing.played();
          return;
        }
        if (type !== 'chat.audio' || !existing.ready) return;
        if (existing.acceptInput && !existing.acceptInput()) return;
        if (!existing.hostess && existing.offerAt !== undefined) {
          // Bound actual PCM duration as well as wall time, even with jitter credit.
          if (existing.thinking || Date.now() >= existing.listenUntil || existing.audioMs >= 8000) return;
          existing.audioMs += 40;
        }
        // 40 ms mono PCM16. Allow one second of jitter, not unbounded uploads.
        existing.credit = Math.min(1000, existing.credit + Date.now() - existing.last);
        existing.last = Date.now();
        if ((existing.credit -= 40) < 0 || typeof audio !== 'string' ||
            audio.length !== 1708 || !/^[a-zA-Z0-9+/]{1707}=$/.test(audio)) return stop(client, 'network');
        existing.received = true;
        return existing.stream.push(audio);
      }
      if (!Number.isSafeInteger(session) || session <= (client.chatSequence ?? 0)) return;
      client.chatSequence = session;
      const reject = reason => reply({type:'chat.end', session, reason});
      if (blocked) return reject(blocked);
      if (existing) return reject('busy');
      const view = snapshot();
      const call = {client, round, speaker:view.self.companionId, session, reply, credit:1000, last:Date.now(),
        offerAt:message.offerAt};
      const routed = message.route !== undefined;
      if (!routed && (message.scope!==undefined || message.target!==undefined || message.mediaSession!==undefined))
        return reject('seat');
      if (routed && (message.route !== 1 || message.offerAt !== undefined || message.role !== undefined ||
          message.afterGreeting || message.resumeActions)) return reject('seat');
      const hostess = call.hostess = message.role === 'hostess';
      if (hostess && (message.consent !== true || !operations?.hostessMemory ||
          (call.offerAt !== undefined && !hostessPolicy.auto))) return reject('seat');
      const offer = !hostess && call.offerAt !== undefined;
      call.resumeActions = !hostess && !offer && message.resumeActions === true;
      call.afterGreeting = !hostess && !offer && message.afterGreeting === true;
      call.waiting = hostess || offer || call.afterGreeting;
      call.voicedToast = call.afterGreeting && message.voicedToast === true;
      const title = guestTitle(message.title);
      if (message.title !== undefined && (!title || title !== message.title)) return reject('seat');
      if (!routed && !allowed(view, call)) return reject('seat');
      active.set(client.guestId, call);
      const live = () => active.get(client.guestId) === call;
      const fail = reason => {
        if (!live()) return;
        if (reason === 'quota' || reason === 'forbidden') {
          blocked = reason;
          for (const other of active.values()) stop(other.client, reason);
          for (const notify of observers) notify(status());
        } else stop(client, reason);
      };
      if (routed) {
        try { startRoomDialogue({call,message,view,snapshot,operations,provider,live,current,fail,stages}); }
        catch { fail('network'); }
        return;
      }
      function timeout(ms) {
        clearTimeout(call.timer);
        call.timer = setTimeout(() => fail('timeout'), ms).unref();
      }
      if (offer) {
        call.open = () => {
          call.audioMs = 0;
          call.listenUntil = Date.now() + 8000;
          timeout(8000);
        };
        timeout(12000);
        try {
          call.stream = provider(offerDialogue, (event, data) => {
            if (!live()) return;
            if (!current()) return stop(client);
            if (event === 'ready' && !call.ready) {
              call.ready = true;
              return reply({type:'chat.ready',session});
            }
            if (call.waiting) return;
            if (event === 'speaking' && call.audioMs && !call.thinking) call.speaking = true;
            if (event === 'thinking' && call.speaking && !call.thinking) {
              call.thinking = true;
              timeout(5000);
              return reply({type:'chat.thinking',session});
            }
            if (event === 'tool' && call.thinking) {
              const choice = offerChoice(data);
              if (!choice || !allowed(snapshot(),call)) return stop(client,'unclear');
              stop(client);
              return reply({type:'chat.offer',session,data:choice});
            }
            if (event === 'done' || event === 'cancelAction') stop(client,'unclear');
          },fail);
          if (!live()) call.stream.close();
        } catch { fail('network'); }
        return;
      }
      const hooks = {operations,endChat:()=>stop(client,'paused'),onDeadline:execute};
      // A private handoff ends the original stream. The new role must pass
      // the normal consent, ownership and availability checks on a fresh start.
      function transfer() {
        const view = snapshot();
        if (!call.userAudio || !live() || !current() || !allowed(view,call) || !hostessWindow(view,view.serverTime))
          return {status:'unavailable'};
        stop(client);
        reply({type:'chat.hostess',session});
      }
      const agent = call.agent = hostess
        ? createHostessAgent({view,offerAt:call.offerAt,...hooks})
        : createCompanionAgent({
        speaker:call.speaker,round,title,recentSolo:recentSolo(view.self,view.serverTime),
        transfer:message.social === true && message.callHostess === true && operations?.hostessMemory ? transfer : null,
        socialEnabled:message.social === true,...hooks
      });
      const seat = call.voicedToast && voiceSeat(view,view.serverTime,true);
      const greeting = hostess ? 'hostess' : seat?.greetingAt && view.serverTime < seat.listenAt
        ? (title ? title + '，' : '') + toastLines.companion : '';
      // Count silence from the end of playback, not the last network packet.
      let nudges = 0;
      call.turn = 0;
      function schedule(opening) {
        if (hostess) return timeout(30000);
        if (!opening && nudges >= 2) return;
        call.idle = setTimeout(() => {
          if (!live()) return;
          try {
            if (!current()) return stop(client);
            if (!allowed(snapshot(), call)) return stop(client, 'seat');
            if (!opening) nudges++;
            call.stream.prompt?.(opening);
          } catch { fail('network'); }
        }, opening ? (call.afterGreeting ? 1800 : 350) : nudges ? 22000 : 12000).unref();
      }
      call.pause = duration => {
        clearTimeout(call.idle);
        call.awaiting = call.responding = false;
        agent.pause();
        // Includes the slowest music load, dance, return and the resume handshake.
        timeout(Math.max(75000, duration + 12000));
      };
      call.resume = () => {
        if (!current()) return stop(client);
        const view = snapshot();
        if (view.show || view.toast) return;
        const result = view.self.actionReturn ?? view.self.soloReturn;
        if (!allowed(view,call) || !result || result.endedAt !== call.activity.endsAt) return stop(client,'seat');
        const actionId = call.activity.id;
        call.activity = null;
        nudges = 0;
        timeout(60000);
        reply({type:'chat.resumed',session,data:actionId});
        if (live()) call.stream.resumeActions(result.skipped,result.activity);
      };
      function execute() {
        if (!agent.pending || !live()) return;
        try {
          if (!current() || !allowed(snapshot(), call)) return stop(client,'seat');
          // Room publication runs synchronously inside execute().
          call.startingAction = call.resumeActions && Boolean(call.stream.resumeActions);
          agent.commit();
          if (live() && !call.activity) {
            timeout(60000);
            schedule(false);
          }
        } catch { fail('seat'); }
        finally { call.startingAction = false; }
      }
      function prepare(item) {
        if (!call.ready || !call.responding) return;
        try {
          if (allowed(snapshot(),call)) return agent.prepare(item);
        } catch { return; }
      }
      // Let the customer answer the toast before trying a new subject.
      call.open = greetingPlayed => hostess ? timeout(8000) : schedule(agent.needsOpening(greetingPlayed));
      call.played = () => {
        call.awaiting = false;
        if (agent.pending) return execute();
        timeout(60000);
        schedule(false);
      };
      timeout(12000);
      call.limit = setTimeout(() => fail('timeout'), hostess ? 300000 : 600000).unref();
      let preparing = false, transcript = '', size = 0;
      try {
        call.stream = provider(agent.dialogue, (event, data) => {
          if (!live()) return false;
          if (!current()) return stop(client);
          if (call.activity) return false;
          if (event === 'ready' && (call.ready || preparing)) return;
          if (event === 'ready' && hostess && !call.stream?.greet) return stop(client,'network');
          if (event === 'ready' && greeting && call.stream?.greet) {
            preparing = true;
            return call.stream.greet(greeting);
          }
          if (preparing) {
            // Keep the generated caption and buffered audio on this socket until the toast ends.
            if (event === 'text') transcript = (transcript + data).slice(0,128);
            if (event === 'audio' && (size += data.length) <= 384000)
              reply({type:'chat.greeting',session,data});
            if (event !== 'done') return;
            preparing = false;
            event = 'ready';
            const usable = size > 0 && size <= 384000;
            data = agent.greeting(greeting,transcript,usable);
            if (hostess) call.greeted = data.greeting;
          } else if (call.waiting && event !== 'ready') return;
          if (event === 'cancelAction') return agent.cancel();
          if (event === 'tool') return prepare(data);
          if (event === 'ready') {
            call.ready = true;
            if (!call.waiting) call.open();
          }
          if (event === 'speaking' || event === 'thinking' || event === 'reply') {
            clearTimeout(call.idle);
            call.awaiting = false;
            call.responding = event === 'reply';
            if (call.responding) {
              agent.reply();
              data = ++call.turn;
            }
            if (event === 'speaking') {
              if (hostess && !call.received) return;
              call.userAudio = call.received;
              call.received = false;
              agent.speaking();
              nudges = 0;
            }
          }
          if (event === 'done') {
            call.awaiting = call.responding;
            call.responding = false;
          }
          if (event !== 'audio' && event !== 'text') timeout(hostess ? 30000 : 60000);
          reply({type:'chat.' + event, session, data});
        }, fail);
        if (!live()) call.stream.close();
      } catch { fail('network'); }
    }
  };
}
