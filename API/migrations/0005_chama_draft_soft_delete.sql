ALTER TABLE public.chama_cycles
  ADD COLUMN IF NOT EXISTS deleted_at TEXT;

ALTER TABLE public.chama_cycles
  ADD COLUMN IF NOT EXISTS deleted_by BIGINT REFERENCES public.profiles(id);

CREATE INDEX IF NOT EXISTS chama_cycles_deleted_at_idx
  ON public.chama_cycles(deleted_at);
