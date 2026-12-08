// A player's square avatar, or their initial when they have none.
const Avatar = ({ url, name, className = 'w-9 h-9 text-base' }: { url: string | null; name: string; className?: string }) =>
  url ? (
    <img src={url} alt="" className={`shrink-0 object-cover ${className}`} />
  ) : (
    <span className={`shrink-0 flex items-center justify-center bg-f1-neutral-700 text-white font-f1 font-black uppercase ${className}`} aria-hidden="true">
      {name.trim().charAt(0)}
    </span>
  );

export default Avatar;
