"use client";

import { FindIcon } from "@/components/game/FindIcon";
import { useGame } from "@/components/game/GameProvider";
import { FINDS, type SpotId } from "@/lib/game";

/** Спрятанный предмет. Нет игры или уже нашли — на странице ничего нет. className — где именно лежит. */
export function GameSpot({ spot, className = "" }: { spot: SpotId; className?: string }) {
  const { game, found, find } = useGame();
  if (!game || found.includes(spot)) return null;
  return (
    <button
      type="button"
      onClick={() => find(spot)}
      aria-label={`${FINDS[game.look].one} из игры — забрать`}
      className={`game-find flex h-14 w-14 items-center justify-center rounded-full ${className}`}
    >
      <FindIcon look={game.look} className="h-11 w-11 drop-shadow-md" />
    </button>
  );
}
