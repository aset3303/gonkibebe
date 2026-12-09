import { config } from './config';
import { createDemoBackend } from './demoBackend';
import { createSupabaseBackend } from './supabaseBackend';
import type { Backend, Role } from './types';

const cache: Partial<Record<Role, Backend>> = {};

export function getBackend(role: Role): Backend {
  if (!cache[role]) cache[role] = config.demo ? createDemoBackend(role) : createSupabaseBackend(role);
  return cache[role]!;
}
