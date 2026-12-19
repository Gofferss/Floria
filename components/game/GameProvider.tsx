"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { collectFind } from "@/lib/actions/game";
import type { GameView, SpotId } from "@/lib/game";

// ================================================================
// Состояние игры в браузере. Сервер — главный: что найдено, он помнит сам
// (lib/game-server.ts), а здесь нажатие отмечается сразу, не дожидаясь ответа.
// ================================================================

type GameState = {
  game: GameView | null;
  found: SpotId[];
  open: boolean;
  setOpen: (open: boolean) => void;
  find: (spot: SpotId) => void;
};

const GameContext = createContext<GameState>({ game: null, found: [], open: false, setOpen: () => {}, find: () => {} });
export const useGame = () => useContext(GameContext);

export function GameProvider({ game, children }: { game: GameView | null; children: React.ReactNode }) {
  const [found, setFound] = useState<SpotId[]>(game?.found ?? []);
  const [open, setOpen] = useState(false);

  // Пришли новые данные с сервера — верим им: другой праздник, проверка заново.
  const fromServer = game ? `${game.key}:${game.found.join(".")}` : "";
  useEffect(() => {
    setFound(game?.found ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromServer]);

  const find = useCallback((spot: SpotId) => {
    setFound((have) => (have.includes(spot) ? have : [...have, spot]));
    setOpen(true);
    collectFind(spot)
      .then((saved) => saved && setFound(saved))
      .catch(() => {
        // Связь пропала: предмет снова на месте, его можно нажать ещё раз.
        setFound((have) => have.filter((id) => id !== spot));
      });
  }, []);

  const value = useMemo(() => ({ game, found, open, setOpen, find }), [game, found, open, find]);
  return <GameContext.Provider value={value}>{children}</GameContext.Provider>;
}
