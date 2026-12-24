alter table public.student_profiles
  alter column phone drop not null,
  alter column whatsapp drop not null,
  alter column student_id_front_path drop not null,
  alter column student_id_back_path drop not null;
