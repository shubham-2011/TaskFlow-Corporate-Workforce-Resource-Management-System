import { Link } from 'react-router-dom';

export default function PageHeader({ title, description, breadcrumbs = [], actions, eyebrow }) {
  return (
    <header className="page-header">
      {eyebrow && <p className="page-header-eyebrow">{eyebrow}</p>}
      {breadcrumbs.length > 0 && (
        <nav className="page-breadcrumbs" aria-label="Breadcrumb">
          {breadcrumbs.map((breadcrumb, index) => (
            <span className="page-breadcrumb-item" key={`${breadcrumb.label}-${index}`}>
              {index > 0 && <span aria-hidden="true">/</span>}
              {breadcrumb.to && index < breadcrumbs.length - 1
                ? <Link to={breadcrumb.to}>{breadcrumb.label}</Link>
                : <span aria-current={index === breadcrumbs.length - 1 ? 'page' : undefined}>{breadcrumb.label}</span>}
            </span>
          ))}
        </nav>
      )}
      <div className="page-header-main">
        <div>
          <h1>{title}</h1>
          {description && <p>{description}</p>}
        </div>
        {actions && <div className="page-header-actions">{actions}</div>}
      </div>
    </header>
  );
}
