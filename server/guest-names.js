// A nickname belongs to one membership, never to an account or a seat number.
// Only a speaker's own nickname is read by the voice adapter.
export function createGuestNames() {
  const rooms = new Map();
  function forget(roomId,memberId) {
    const room = rooms.get(roomId);
    room?.delete(memberId);
    if (!room?.size) rooms.delete(roomId);
  }
  return {
    own:(roomId,memberId) => rooms.get(roomId)?.get(memberId)?.nickname,
    set(roomId,memberId,guestId,nickname) {
      if (nickname === null) {
        forget(roomId,memberId);
        return true;
      }
      if (!validNickname(nickname)) return false;
      if (!rooms.has(roomId)) rooms.set(roomId,new Map());
      rooms.get(roomId).set(memberId,{guestId,nickname});
      return true;
    },
    leave(roomId,guestId) {
      for (const [memberId,item] of rooms.get(roomId) ?? [])
        if (item.guestId === guestId) forget(roomId,memberId);
    },
    clear:()=>rooms.clear(),
    resolve(view,guest) {
      const room = rooms.get(view.roomId);
      const seat = /^(10|[1-9])号座?$/.exec(guest);
      const matches = view.members.filter(m => {
        if (guest === '我') return m.memberId === view.self.memberId;
        if (seat) return m.slot === Number(seat[1]);
        return room?.get(m.memberId)?.nickname.toLowerCase() === guest.toLowerCase();
      });
      if (matches.length !== 1) return {reason:matches.length ? 'duplicate' : 'unknown'};
      const [member] = matches;
      if (member.journey !== 'seated' || member.online === false) return {reason:'away'};
      return {id:member.memberId};
    }
  };
}

export function validNickname(nickname) {
  return !(typeof nickname !== 'string' || !/^[\p{Script=Han}A-Za-z]{1,12}$/u.test(nickname) ||
          /^(我|自己|你|他|她|这位|那位|[一二三四五六七八九十]+号座?)$/.test(nickname));
}
