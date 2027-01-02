export const outfits = { suit: '商务西装', casual: '都市休闲', street: '潮流街头' };

export function portrait(id) {
  const image = document.createElement('img');
  image.className = 'portrait';
  image.alt = '';
  image.width = 480;
  image.height = 780;
  image.src = '/assets/portraits/' + (Object.hasOwn(outfits, id) ? id : 'suit') + '.jpg';
  return image;
}
