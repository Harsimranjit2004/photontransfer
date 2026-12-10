const GRID = ["#######..", "#.....#..", "#.###.#..", "#.###.#.o", "#.###.#..", "#.....#o.", "#######..", "......o.o", "...o.o..o"];

/** The PhotonTransfer mark: a finder pattern whose corner breaks into travelling modules. */
export function Logo() {
  return (
    <svg viewBox="0 0 9 9" shapeRendering="crispEdges" aria-hidden="true">
      {GRID.flatMap((row, y) =>
        [...row].map((ch, x) =>
          ch === "." ? null : <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={ch === "#" ? "currentColor" : "var(--beam)"} />,
        ),
      )}
    </svg>
  );
}
