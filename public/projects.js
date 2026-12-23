// vr.phylab.uk — the list of projects. To add one: add an entry here and make a folder with that slug
// (public/<slug>/index.html). Its address is then vr.phylab.uk/<slug>/ and it appears on the home page.
// screen: true — the project also has a big-screen page at /<slug>/screen/; its box then shows VR (left) and Screen (right). pictures: true — and a page at /<slug>/pictures/ for taking pictures.
export const PROJECTS = [
  { slug: "hammer",  title: "Hammer throw", blurb: "Pick up a hammer in a stadium, swing it round and let go. The big screen shows from above which way it flies.", screen: true, pictures: true },
  { slug: "explore", title: "Explore", blurb: "Place charges and charged objects in 3D and walk around their electric field lines." },
  { slug: "match",   title: "Match",   blurb: "A field is shown in orange. Place hidden charges to make the same field." },
  { slug: "case",    title: "The fallen flowerpot", blurb: "A flowerpot fell from a balcony and broke. Look for clues, measure, and work out which floor it fell from." },
  { slug: "lab",     title: "Electromagnetism lab", blurb: "Walk round a lab of charges, plates, magnets and a coil, and fire particles through their fields.", developing: true },
  { slug: "duel",    title: "Duel",    blurb: "Two players. Shield yourself with an electric or a magnetic field and fire charges at each other.", developing: true },
  { slug: "crystal", title: "Crystal unit cells", blurb: "Take one unit cell out of a crystal and see how much of each atom really belongs to it.", developing: true },
  { slug: "cabinet", title: "Crystal cabinet", blurb: "Nine crystals in a cabinet. Take one out and zoom from the object down to its atoms.", developing: true },
];
