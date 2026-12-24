import { Graphics } from 'pixi.js';

export const christmasProjectile = (cane: boolean) => {
  if (!cane) {
    return new Graphics().circle(8, 0, 8).fill(0xffffff).stroke({
      width: 2,
      color: 0x97d5ff,
    });
  }

  const candy = new Graphics()
    .moveTo(0, 0).lineTo(28, 0).bezierCurveTo(40, 0, 40, -14, 28, -14)
    .stroke({
      width: 6,
      color: 0xffffff,
      cap: 'round',
    });

  for (let x = 2; x < 30; x += 8) {
    candy.moveTo(x, 3).lineTo(x + 3, -3).stroke({
      width: 3,
      color: 0xd32635,
    });
  }

  return candy;
};
