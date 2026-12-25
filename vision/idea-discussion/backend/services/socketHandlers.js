/** MongoDB の ObjectId を表す 24 桁の 16 進数 */
const OBJECT_ID_PATTERN = /^[0-9a-f]{24}$/i;

const isObjectId = (value) =>
  typeof value === "string" && OBJECT_ID_PATTERN.test(value);

/**
 * 接続ごとの購読・購読の解除（テーマ・スレッドのルーム）を登録する（server.js から呼び出す）
 *
 * イベントの値は、ログインしていない人も自由に作って送れる。ハンドラの中で例外が投げられると
 * プロセスごと止まるため、文字列の ID と確かめるまで、ログへの埋め込みにも使わない。
 *
 * @param {import("socket.io").Server} io - Socket.IO のサーバー
 */
export function registerSocketHandlers(io) {
  io.on("connection", (socket) => {
    console.log(`Socket connected: ${socket.id}`);

    for (const room of ["theme", "thread"]) {
      socket.on(`subscribe-${room}`, (id) => {
        if (!isObjectId(id)) {
          console.warn(`Socket ${socket.id} sent an invalid ${room} ID`);
          return;
        }
        console.log(`Socket ${socket.id} subscribing to ${room}: ${id}`);
        socket.join(`${room}:${id}`);
      });

      socket.on(`unsubscribe-${room}`, (id) => {
        if (!isObjectId(id)) return;
        console.log(`Socket ${socket.id} unsubscribing from ${room}: ${id}`);
        socket.leave(`${room}:${id}`);
      });
    }

    socket.on("disconnect", () => {
      console.log(`Socket disconnected: ${socket.id}`);
    });
  });
}
