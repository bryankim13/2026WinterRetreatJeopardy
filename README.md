# Buzzroom

Buzzroom is a live, host-led team trivia game with a 30-clue board, phone buzzers, and an automatic scoreboard.

## Run it

Requires Node.js 20 or newer. Run `npm ci` once to install the local QR encoder.

```sh
npm start
```

1. On the host computer, open <http://localhost:3000/>.
2. Connect the host computer and team phones to the same network. Scan the team QR code on the projector board or in **Invite teams** to prefill the room code, copy the join link, or have teams open the address shown on the board and enter the room code.
3. Choose a clue and select **Open buzzers**. Everyone sees the buzz order. The first team answers aloud while other teams can still buzz once to join the queue.
4. Mark the answer correct to add points or incorrect to subtract points. An incorrect response passes the turn to the next team while the answer is hidden. A correct response or manual reveal closes the queue.
5. Select **Reveal answer** to show the answer to everyone. This control becomes available after you open the buzzers.

If phones cannot open the invite link, verify that the host computer allows incoming connections on port 3000 and that the network allows devices to communicate. If the host has several network interfaces, open the host board using the IP address the phones can reach to generate invites for that address.

Rooms and scores are held in memory and are cleared when the server stops. Refreshing the host tab or a team tab reconnects that tab to its room while the server stays running.

Set `PORT` to use a different port. For teams outside the local network, run the app on a shared host that supports long-lived server-sent event streams.

## Retreat supplies

For Game On, prepare one cookie per team plus spares, 10 stackable cups per team, an inflated balloon per team, a turnaround marker, 10 sheets of paper per team, and a timer. Silent Lineup uses four players per team. Select **Start challenge**. Each team buzzes once when finished. Everyone sees the order the server received the buzzes. Verify the first finish, then award points or skip the team to advance to the next finish. Skipped teams stay listed and cannot buzz again during that challenge. Each challenge awards its tile value once.

## Private hosting

Open **Host setup** on the room computer before projecting. Scan the single-use QR code with a phone on the same Wi-Fi, or open the private controller on a separate laptop screen. The link expires after two minutes. Pairing again replaces the previous controller.

Choose **Open projector view** and project only that tab. Select clues, open buzzers, score teams and reveal answers from the private controller. The controller shows the answer immediately. The projector and team phones receive it only after manual reveal. If you start a new room, repeat setup for that room.

Currently deployed on Render (https://dashboard.render.com/), using this URL: https://two026winterretreatjeopardy.onrender.com

## Final wager

Select **Final wager** above the board. You can start once at least one team joins, even if there are clues left. Confirming closes the board and team registration. Each team locks a private whole-number wager between zero and its positive score. Teams at zero or below can play for zero points.

Wait for the wagers, then show the question to start the 60-second timer. Missing wagers default to zero. When everyone submits or time runs out, reveal submissions in ascending order of pre-round score. Mark each answer correct to add the wager or incorrect to subtract it. A missing answer loses the wager. The final reveal shows the answer and the winner or tied winners. Edit the final category, question and answer in `public/deck.js`.
