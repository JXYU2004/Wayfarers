import type { PlaceRecommendation } from "@/types/recommendations";

// Static Japan examples only. Illustrations are local category placeholders,
// not photographs of these places. Replace this source at the route boundary.
export const mockRecommendations: PlaceRecommendation[] = (
  [
    {
      id: "food-kuromon",
      category: "food",
      name: "Kuromon Ichiba Market",
      tags: ["Street food", "Osaka"],
      description:
        "Wander beneath covered arcades for grilled seafood, fresh fruit and a taste of Osaka’s lively food scene.",
    },
    {
      id: "food-dotonbori",
      category: "food",
      name: "Dotonbori Food Street",
      tags: ["Local flavours", "Osaka"],
      description:
        "Follow the canal past glowing signs and try takoyaki and okonomiyaki at bustling street stalls.",
    },
    {
      id: "food-nishiki",
      category: "food",
      name: "Nishiki Market",
      tags: ["Market", "Kyoto"],
      description:
        "Sample pickles, sesame sweets and seasonal specialities along Kyoto’s centuries-old kitchen street.",
    },
    {
      id: "food-tsukiji",
      category: "food",
      name: "Tsukiji Outer Market",
      tags: ["Seafood", "Tokyo"],
      description:
        "Start the morning with sushi, warm tamagoyaki and small shops tucked into a maze of market lanes.",
    },
    {
      id: "food-ichijoji",
      category: "food",
      name: "Ichijoji Ramen District",
      tags: ["Ramen", "Kyoto"],
      description:
        "Explore a neighbourhood of independent ramen shops, each with its own rich broth and loyal local following.",
    },
    {
      id: "nature-kawaguchi",
      category: "nature",
      name: "Lake Kawaguchi",
      tags: ["Lakeside", "Yamanashi"],
      description:
        "Take a quiet lakeside walk with Mount Fuji on the horizon and changing colours along the shore.",
    },
    {
      id: "nature-arashiyama",
      category: "nature",
      name: "Arashiyama Bamboo Grove",
      tags: ["Forest walk", "Kyoto"],
      description:
        "Follow winding paths beneath soaring bamboo, then linger by the river in this green corner of Kyoto.",
    },
    {
      id: "nature-fuji",
      category: "nature",
      name: "Mount Fuji",
      tags: ["Mountain views", "Shizuoka"],
      description:
        "Discover viewpoints around Japan’s iconic peak, with open skies and landscapes that shift with the seasons.",
    },
    {
      id: "nature-shinjuku",
      category: "nature",
      name: "Shinjuku Gyoen",
      tags: ["Gardens", "Tokyo"],
      description:
        "Slow down among landscaped gardens, broad lawns and seasonal blossoms just beyond the busy city streets.",
    },
    {
      id: "nature-minoh",
      category: "nature",
      name: "Minoh Falls",
      tags: ["Waterfall", "Osaka"],
      description:
        "Walk a wooded trail beside a gentle stream to a waterfall framed by maples and moss-covered rocks.",
    },
    {
      id: "culture-osaka-castle",
      category: "culture",
      name: "Osaka Castle",
      tags: ["History", "Osaka"],
      description:
        "Explore the castle grounds, stone walls and surrounding park for a glimpse of Osaka’s storied past.",
    },
    {
      id: "culture-fushimi",
      category: "culture",
      name: "Fushimi Inari Taisha",
      tags: ["Shrine", "Kyoto"],
      description:
        "Follow vermilion torii gates along forested paths at one of Kyoto’s most recognisable sacred sites.",
    },
    {
      id: "culture-kiyomizu",
      category: "culture",
      name: "Kiyomizu-dera",
      tags: ["Temple", "Kyoto"],
      description:
        "Look out over Kyoto from a wooden temple terrace, then explore the traditional lanes below.",
    },
    {
      id: "culture-museum",
      category: "culture",
      name: "Osaka Museum of History",
      tags: ["Museum", "Osaka"],
      description:
        "Trace the city’s transformation through detailed exhibits and views across the neighbouring castle grounds.",
    },
    {
      id: "culture-gion",
      category: "culture",
      name: "Gion Historic District",
      tags: ["Architecture", "Kyoto"],
      description:
        "Explore lanes lined with wooden townhouses, traditional teahouses and the soft glow of evening lanterns.",
    },
    {
      id: "sights-tokyo-tower",
      category: "sightseeing",
      name: "Tokyo Tower",
      tags: ["City views", "Tokyo"],
      description:
        "See the city unfold from a familiar skyline landmark, with neighbourhoods stretching towards the horizon.",
    },
    {
      id: "sights-umeda",
      category: "sightseeing",
      name: "Umeda Sky Building",
      tags: ["Architecture", "Osaka"],
      description:
        "Head above the city for sweeping skyline views from the open-air observatory and its distinctive twin towers.",
    },
    {
      id: "sights-nara",
      category: "sightseeing",
      name: "Nara Park",
      tags: ["Landmark", "Nara"],
      description:
        "Stroll through open parkland shared with free-roaming deer, with historic temples a short walk away.",
    },
    {
      id: "sights-shibuya",
      category: "sightseeing",
      name: "Shibuya Crossing",
      tags: ["City life", "Tokyo"],
      description:
        "Watch streams of people cross beneath giant screens at one of the city’s most memorable intersections.",
    },
    {
      id: "sights-miyajima",
      category: "sightseeing",
      name: "Itsukushima Shrine",
      tags: ["Waterfront", "Miyajima"],
      description:
        "Discover shrine buildings set along the water and a striking torii gate whose setting changes with the tide.",
    },
    {
      id: "adventure-hakone",
      category: "adventure",
      name: "Hakone Old Tokaido Trail",
      tags: ["Hiking", "Hakone"],
      description:
        "Walk stretches of an old stone road through cedar woods and stop at a traditional teahouse along the way.",
    },
    {
      id: "adventure-hoshinoya",
      category: "adventure",
      name: "Hozugawa River Boat Ride",
      tags: ["River adventure", "Kyoto"],
      description:
        "Travel through a wooded gorge on a traditional boat ride, watching the river bend between steep green hills.",
    },
    {
      id: "adventure-shimanami",
      category: "adventure",
      name: "Shimanami Kaido",
      tags: ["Cycling", "Seto Inland Sea"],
      description:
        "Pedal between islands and sweeping bridges, with sea views and small harbour towns along the route.",
    },
    {
      id: "adventure-takao",
      category: "adventure",
      name: "Mount Takao",
      tags: ["Day hike", "Tokyo"],
      description:
        "Choose a trail through forested slopes to a summit with wide views and small temples on the way.",
    },
    {
      id: "adventure-yoshino",
      category: "adventure",
      name: "Yoshino River",
      tags: ["Rafting", "Shikoku"],
      description:
        "Explore dramatic gorges and lively stretches of river on an outdoor adventure in mountainous Shikoku.",
    },
    {
      id: "shopping-shinsaibashi",
      category: "shopping",
      name: "Shinsaibashi-suji",
      tags: ["Shopping arcade", "Osaka"],
      description:
        "Browse a long covered arcade of fashion stores, small boutiques and snack stops in the heart of Osaka.",
    },
    {
      id: "shopping-teramachi",
      category: "shopping",
      name: "Teramachi Shopping Arcade",
      tags: ["Independent shops", "Kyoto"],
      description:
        "Find stationery, books, clothing and small shrines tucked between the shops of this walkable arcade.",
    },
    {
      id: "shopping-akihabara",
      category: "shopping",
      name: "Akihabara",
      tags: ["Games & arcades", "Tokyo"],
      description:
        "Explore floors of electronics, gaming shops and arcades in a neighbourhood filled with pop-culture energy.",
    },
    {
      id: "shopping-amerikamura",
      category: "shopping",
      name: "Amerikamura",
      tags: ["Vintage", "Osaka"],
      description:
        "Browse vintage clothing and record shops around a lively meeting place for Osaka’s creative community.",
    },
    {
      id: "shopping-shimokitazawa",
      category: "shopping",
      name: "Shimokitazawa",
      tags: ["Music & vintage", "Tokyo"],
      description:
        "Spend an afternoon discovering second-hand shops, intimate music venues and independent cafes.",
    },
    {
      id: "relaxation-arima",
      category: "relaxation",
      name: "Arima Onsen",
      tags: ["Hot springs", "Kobe"],
      description:
        "Unwind in a hillside hot-spring town known for traditional bathhouses and quiet, winding streets.",
    },
    {
      id: "relaxation-kamo",
      category: "relaxation",
      name: "Kamo River",
      tags: ["Riverside", "Kyoto"],
      description:
        "Take a leisurely walk along the riverbanks, pause on the stepping stones or settle in for a slow afternoon.",
    },
    {
      id: "relaxation-nakanoshima",
      category: "relaxation",
      name: "Nakanoshima Park",
      tags: ["City escape", "Osaka"],
      description:
        "Find a peaceful riverside patch of green between city buildings, with garden paths and room to pause.",
    },
    {
      id: "relaxation-shuzenji",
      category: "relaxation",
      name: "Shuzenji Onsen",
      tags: ["Hot-spring town", "Izu"],
      description:
        "Follow a quiet bamboo path beside the river and enjoy the gentle pace of a historic hot-spring village.",
    },
    {
      id: "relaxation-ohori",
      category: "relaxation",
      name: "Ohori Park",
      tags: ["Lakeside walk", "Fukuoka"],
      description:
        "Circle the broad pond on easy paths, stop at a waterside cafe and enjoy a little space away from the city.",
    },
    {
      id: "hidden-nakazakicho",
      category: "hiddenGems",
      name: "Nakazakicho",
      tags: ["Local cafes", "Osaka"],
      description:
        "Wander narrow lanes where old wooden houses have become tiny cafes, galleries and independent shops.",
    },
    {
      id: "hidden-ine",
      category: "hiddenGems",
      name: "Ine Boathouse Village",
      tags: ["Coastal village", "Kyoto Prefecture"],
      description:
        "Discover a sheltered bay lined with traditional boathouses and a slower rhythm of life by the water.",
    },
    {
      id: "hidden-ohara",
      category: "hiddenGems",
      name: "Ohara Village",
      tags: ["Countryside", "Kyoto"],
      description:
        "Explore a rural valley of vegetable fields, quiet temples and moss gardens beyond central Kyoto.",
    },
    {
      id: "hidden-yanaka",
      category: "hiddenGems",
      name: "Yanaka Ginza",
      tags: ["Neighbourhood", "Tokyo"],
      description:
        "Browse small family-run shops and snack stalls in a neighbourhood with a relaxed, old-town atmosphere.",
    },
    {
      id: "hidden-kurashiki",
      category: "hiddenGems",
      name: "Kurashiki Bikan Quarter",
      tags: ["Canals", "Okayama"],
      description:
        "Follow willow-lined canals past white-walled storehouses, craft shops and tucked-away courtyards.",
    },
  ] satisfies PlaceRecommendation[]
).map((place) => ({
  ...place,
  imageUrl: `/images/recommendations/${place.category}.svg`,
}));
