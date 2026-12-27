import {
  Bath, BookOpen, BrushCleaning, Building2, CalendarCheck, Camera, Car, ClipboardCheck, ClipboardList, DoorOpen, Droplet, Fan, Flame, Hammer, House, KeyRound, Leaf, Lightbulb, Lock,
  type LucideIcon, Monitor, Package, Paintbrush, Phone, SearchCheck, Settings, Shield, ShieldCheck, ShoppingCart, Snowflake, Tag, Trash2, Trees, TriangleAlert, Truck, Users, Utensils, Volume2, Wifi, Wrench, Zap,
} from 'lucide-react';
import type { Category } from '@shared/contracts/category';

export const categoryIcons: Record<Category['icon'], LucideIcon> = {
  tag: Tag, wrench: Wrench, hammer: Hammer, zap: Zap, droplet: Droplet, flame: Flame, fan: Fan, snowflake: Snowflake, lightbulb: Lightbulb, shield: Shield, 'shield-check': ShieldCheck, 'triangle-alert': TriangleAlert,
  'clipboard-check': ClipboardCheck, 'clipboard-list': ClipboardList, 'calendar-check': CalendarCheck, paintbrush: Paintbrush, 'brush-cleaning': BrushCleaning, 'trash-2': Trash2, trees: Trees, leaf: Leaf, truck: Truck, car: Car,
  'building-2': Building2, house: House, 'door-open': DoorOpen, 'key-round': KeyRound, lock: Lock, camera: Camera, monitor: Monitor, wifi: Wifi, phone: Phone, 'volume-2': Volume2, utensils: Utensils, bath: Bath,
  'book-open': BookOpen, users: Users, package: Package, 'shopping-cart': ShoppingCart, settings: Settings, 'search-check': SearchCheck,
};
