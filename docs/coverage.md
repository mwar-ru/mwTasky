# Карта Tasky API v2

В [встроенной OpenAPI-спецификации](openapi.yaml) описана 31 операция. Для каждой в приложении есть построитель запроса, соответствующий сценарий интерфейса и форма в **«Ещё → Все методы API»**. Доступ к операциям определяется разрешениями ключа, тарифом и правами на объекты в Tasky.

## Операции и интерфейс

| Метод и путь | operationId | Где используется |
|---|---|---|
| `GET /me` | `getMe` | Вход и проверка подключений |
| `GET /account` | `getAccount` | Ещё → Аккаунт |
| `GET /account/users` | `listUsers` | Ещё → Сотрудники; выбор участников |
| `PUT /account/users/{user_id}/photo` | `setUserPhoto` | Карточка сотрудника → Установить фото |
| `DELETE /account/users/{user_id}/photo` | `deleteUserPhoto` | Карточка сотрудника → Сбросить фото |
| `GET /custom_fields` | `listCustomFields` | Ещё → Кастомные поля; формы задач и фильтров |
| `GET /tasks` | `listTasks` | Задачи; список проекта; недавние задачи |
| `POST /tasks` | `createTask` | Задачи → Новая задача |
| `GET /tasks/search` | `searchTasks` | Поиск задач по названию или номеру |
| `GET /tasks/{task_id}` | `getTask` | Карточка задачи; восстановление последней задачи таймера |
| `PATCH /tasks/{task_id}` | `updateTask` | Карточка и быстрые действия с задачей |
| `DELETE /tasks/{task_id}` | `deleteTask` | Карточка → Удалить задачу |
| `POST /tasks/{task_id}/files` | `uploadTaskFile` | Карточка → Вложения → Файл |
| `GET /tasks/{task_id}/files/{file_id}` | `downloadTaskFile` | Вложения → Скачать |
| `DELETE /tasks/{task_id}/files/{file_id}` | `deleteTaskFile` | Вложения → Удалить файл |
| `POST /tasks/{task_id}/stage` | `moveTaskStage` | Доска, список проекта, карточка → Переместить |
| `POST /tasks/{task_id}/projects` | `changeTaskProjects` | Карточка → Проекты → Изменить |
| `POST /tasks/{task_id}/subtasks` | `createSubtask` | Карточка → Подзадачи → Добавить |
| `POST /tasks/{task_id}/timer` | `taskTimer` | Запуск и пауза в строке, карточке и плашке; изменение и очистка времени в карточке |
| `GET /timer` | `getActiveTimer` | Нижняя плашка; Ещё → Трекер времени |
| `GET /tasks/{task_id}/feed` | `getTaskFeed` | Карточка → История |
| `GET /tasks/{task_id}/comments` | `listComments` | Карточка → Комментарии |
| `POST /tasks/{task_id}/comments` | `addComment` | Комментарии → Комментарий / Ответить |
| `DELETE /tasks/{task_id}/comments/{comment_id}` | `deleteComment` | Комментарии → Удалить |
| `GET /notifications` | `listNotifications` | Лента |
| `GET /projects` | `listProjects` | Проекты; избранные проекты; выбор проекта; доска |
| `POST /projects` | `createProject` | Проекты → Новый проект |
| `GET /projects/{project_id}/stages/{stage_id}/tasks` | `listStageTasks` | Доска → выбранный этап |
| `GET /projects/search` | `searchProjects` | Поиск проектов |
| `GET /reports/worktime` | `getWorktimeReport` | Ещё → Отчёты |
| `GET /reports/projects/{project_id}` | `getProjectReport` | Проект → Статистика; Отчёты → Статистика по проекту |

## Особенности контракта

- Поиск задач — отдельная операция по названию или номеру. Фильтры обычного списка не применяются к этому запросу.
- Сервер может вернуть `review` при завершении задачи с контролем. Интерфейс использует состояние из ответа сервера.
- Счётчик комментариев и вложения относятся к карточке задачи. В элементе списка эти данные не предусмотрены контрактом.
- Встроенного поля приоритета нет. Приоритет может быть кастомным полем рабочего пространства.
- Чтение карточки задачи и ленты не отмечает уведомления прочитанными. Операции изменения прочитанности в спецификации нет.
- В спецификации нет операций редактирования и удаления существующих проектов, изменения набора этапов и настройки повторения задач.
- `GET /timer` возвращает активный таймер текущего пользователя. История последнего запуска между устройствами в API не описана.

Сохранённые подключения, фильтры, недавние задачи и текстовые черновики — локальные функции клиента. Они хранятся отдельно для каждого подключения.

## Проверки контракта

[Контрактные тесты](../tests/contract.test.js) сопоставляют запросы со встроенной спецификацией. Основные сценарии интерфейса описаны в [ui_smoke.py](../tests/ui_smoke.py), а переключение подключений, навигация и черновики — в [ui_connections.py](../tests/ui_connections.py).
