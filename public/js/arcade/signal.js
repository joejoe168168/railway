// Placeholder: replaced by the real game (see the contract in ../arcade.js).
import { Board, bareLevel } from '../world.js';

export const how = ['Coming soon!'];
export const voice = false;
export function create() {
  return { board: new Board(bareLevel({ w: 8, h: 8 })), start() {}, update() {} };
}
