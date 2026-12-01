import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Camera,
  CarFront,
  Check,
  ChevronDown,
  CircleHelp,
  Coffee,
  Compass,
  Footprints,
  Gem,
  Heart,
  Info,
  Landmark,
  Leaf,
  LoaderCircle,
  LockKeyhole,
  MapPin,
  Minus,
  MoreHorizontal,
  Mountain,
  Plus,
  Route,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  Sun,
  TrainFront,
  TreePine,
  UserRound,
  UsersRound,
  Utensils,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";

const icons: Record<string, LucideIcon> = {
  arrowDown: ArrowDown,
  arrowLeft: ArrowLeft,
  arrowRight: ArrowRight,
  calendar: CalendarDays,
  camera: Camera,
  car: CarFront,
  check: Check,
  chevronDown: ChevronDown,
  coffee: Coffee,
  compass: Compass,
  family: UsersRound,
  footprints: Footprints,
  gem: Gem,
  heart: Heart,
  help: CircleHelp,
  info: Info,
  landmark: Landmark,
  leaf: Leaf,
  loader: LoaderCircle,
  lock: LockKeyhole,
  mapPin: MapPin,
  minus: Minus,
  more: MoreHorizontal,
  mountain: Mountain,
  plus: Plus,
  route: Route,
  shield: ShieldCheck,
  bag: ShoppingBag,
  sparkles: Sparkles,
  star: Star,
  sun: Sun,
  train: TrainFront,
  tree: TreePine,
  user: UserRound,
  users: UsersRound,
  utensils: Utensils,
  wallet: Wallet,
  x: X,
};

export function Icon({
  name,
  size = 18,
  className = "",
}: {
  name: string;
  size?: number;
  className?: string;
}) {
  const Component = icons[name] ?? Compass;
  return <Component size={size} strokeWidth={1.6} className={className} aria-hidden="true" />;
}

export function BrandMark({ className = "" }: { className?: string }) {
  return (
    <svg
      className={className}
      width="37"
      height="37"
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="20" cy="20" r="17.5" stroke="currentColor" strokeWidth="1" />
      <path
        d="m20 4 3.3 12.7L36 20l-12.7 3.3L20 36l-3.3-12.7L4 20l12.7-3.3L20 4Z"
        fill="currentColor"
      />
      <path
        d="m20 11 1.8 7.2L29 20l-7.2 1.8L20 29l-1.8-7.2L11 20l7.2-1.8L20 11Z"
        fill="var(--cream)"
      />
      <circle cx="20" cy="20" r="2" fill="currentColor" />
    </svg>
  );
}
